import { config } from "@fuutu/config";
import type { APIRequestContext, Page } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";
import { createFreshUser } from "./fresh-user";

/**
 * Forced organizations mode: a user without an organization lands on
 * /organizations, except in the account settings. The gate runs in the
 * `(app)/(org-required)` layout — not in the (app) layout that
 * /organizations shares, where a redirect cached on soft navigation fired
 * again on /organizations itself (QA B4-3, the class of QA B01). Runs only
 * where the app sets `organizationsMode: "forced"`.
 */
const FORCED = config.features.organizationsMode === "forced";

/** Every `/organizations?_rsc=` request the page sends from now on. */
function organizationsRsc(page: Page): string[] {
	const requests: string[] = [];
	page.on("request", (req) => {
		const url = new URL(req.url());
		if (url.pathname === "/organizations" && url.searchParams.has("_rsc")) {
			requests.push(req.url());
		}
	});
	return requests;
}

/**
 * `path` answers an HTTP redirect to a URL matching `location` — a real
 * 307 sent before the page streams, not a 200 whose HTML redirects with
 * `<meta http-equiv="refresh">` after a second (axe `meta-refresh`). A
 * redirect thrown behind a `loading.tsx` boundary does the latter.
 */
async function expectHttpRedirect(
	request: APIRequestContext,
	path: string,
	location: RegExp,
): Promise<void> {
	const response = await request.get(path, { maxRedirects: 0 });
	const metaRefresh = /http-equiv="refresh"/i.test(await response.text());
	expect(metaRefresh, `${path} redirects with a meta refresh`).toBe(false);
	expect(response.status(), `${path} status`).toBe(307);
	expect(response.headers().location ?? "").toMatch(location);
}

const noOrgTest = test.extend<{
	noOrg: Awaited<ReturnType<typeof createFreshUser>>;
}>({
	// Onboarded with an organization, which they then deleted — the user
	// forced mode sends to /organizations.
	noOrg: async ({ browser, baseURL, request }, use) => {
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const headers = { origin: new URL(baseURL ?? "").origin };
			const created = await user.context.request.post("/api/organizations", {
				data: {
					name: "Forced Gate Org",
					slug: `forced-gate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
				},
				headers,
			});
			expect(created.ok(), await created.text()).toBe(true);
			const { id } = (await created.json()) as { id: string };
			const { page } = user;
			await page.goto("/onboarding");
			await page.getByLabel(/full name/i).fill("Forced Gate User");
			await page.getByRole("button", { name: /continue/i }).click();
			await page.getByRole("button", { name: /go to dashboard/i }).click();
			await expect(page).not.toHaveURL(/\/onboarding/, { timeout: 15_000 });
			const deleted = await user.context.request.delete(
				`/api/organizations/${id}`,
				{ headers },
			);
			expect(deleted.ok(), await deleted.text()).toBe(true);
			await use(user);
		} finally {
			await user.cleanup();
		}
	},
});

test.describe("forced organizations — a user without an organization", () => {
	test.skip(!FORCED, 'organizationsMode is not "forced"');

	noOrgTest(
		"signing in lands on /organizations without an RSC loop",
		async ({ noOrg, baseURL }) => {
			const { page, context } = noOrg;
			await context.clearCookies();
			await context.addCookies([
				{ name: "fuutu.consent.v1", value: "granted", url: baseURL ?? "" },
			]);
			const rsc = organizationsRsc(page);
			await page.goto("/auth/sign-in");
			await page.getByLabel("Email").fill(noOrg.email);
			await page.getByLabel("Password").fill("FreshPassword!2345");
			await page.getByRole("button", { name: "Sign in", exact: true }).click();

			// Regression (QA B4-3): an empty page while the client re-requested
			// `/organizations?_rsc=…` hundreds of times a second.
			await expect(page).toHaveURL(/\/organizations$/, { timeout: 15_000 });
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
				timeout: 10_000,
			});
			const settled = rsc.length;
			await page.waitForTimeout(2_000);
			expect(
				rsc.length - settled,
				"/organizations kept re-requesting its RSC payload",
			).toBe(0);
			expect(rsc.length).toBeLessThan(5);
		},
	);

	noOrgTest(
		"account settings stay open, and a client navigation out of them is gated",
		async ({ noOrg }) => {
			const { page } = noOrg;
			await page.goto("/settings");
			await expect(page).toHaveURL(/\/settings$/);
			// Regression (QA B4-3): the (app) layout is not re-rendered on soft
			// navigation, so its pathname check let /dashboard through.
			await page.locator('a[href="/dashboard"]').first().click();
			await expect(page).toHaveURL(/\/organizations$/, { timeout: 15_000 });
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		},
	);

	// Regression: the (org-required) gate ran behind `(app)/loading.tsx`,
	// so its redirect came as a meta refresh after the skeleton.
	noOrgTest(
		"the organization gate answers an HTTP redirect to /organizations",
		async ({ noOrg }) => {
			for (const path of ["/dashboard", "/choose-plan"]) {
				await expectHttpRedirect(
					noOrg.context.request,
					path,
					/^(https?:\/\/[^/]+)?\/organizations$/,
				);
			}
		},
	);

	// Regression (QA N6): the admin area sat in (org-required), so a system
	// admin who belongs to no customer org was sent to /organizations.
	noOrgTest(
		"a system admin without an organization opens the admin area",
		async ({ noOrg, request, baseURL }) => {
			const { page, context } = noOrg;
			const headers = { origin: new URL(baseURL ?? "").origin };
			const me = await context.request.get("/api/auth/get-session");
			const { user } = (await me.json()) as { user: { id: string } };
			const setRole = (role: "admin" | "user") =>
				request.post(`/api/admin/users/${user.id}/role`, {
					data: { role, reason: "E2E: admin without an organization" },
					headers,
				});
			const promoted = await setRole("admin");
			expect(promoted.ok(), await promoted.text()).toBe(true);
			try {
				// A fresh session carries the new role.
				await context.clearCookies();
				await context.addCookies([
					{ name: "fuutu.consent.v1", value: "granted", url: baseURL ?? "" },
				]);
				await page.goto("/auth/sign-in");
				await page.getByLabel("Email").fill(noOrg.email);
				await page.getByLabel("Password").fill("FreshPassword!2345");
				await page
					.getByRole("button", { name: "Sign in", exact: true })
					.click();
				await expect(page).toHaveURL(/\/organizations$/, { timeout: 15_000 });

				// A layout redirect streams behind loading.tsx and fires on the
				// client: wait for the page, then check it stayed.
				await page.goto("/admin");
				await page.waitForLoadState("networkidle");
				await expect(page.getByRole("heading", { level: 1 })).toHaveText(
					/users/i,
				);
				await expect(page).toHaveURL(/\/admin\/users$/);
			} finally {
				// Admins cannot be deleted: demote before the cleanup.
				await setRole("user");
			}
		},
	);
});

/**
 * Forced mode is org-only (QA N4): no personal workspace. The personal
 * landing (/dashboard — sign-in, onboarding, the logo) and the personal
 * AI chat redirect into the org; the account settings stay personal but
 * show no personal credits; the switcher never says "Personal Account".
 */
const withOrgTest = test.extend<{
	withOrg: Awaited<ReturnType<typeof createFreshUser>> & { slug: string };
}>({
	withOrg: async ({ browser, baseURL, request }, use) => {
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const slug = `forced-org-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
			const created = await user.context.request.post("/api/organizations", {
				data: { name: "Forced Org", slug },
				headers: { origin: new URL(baseURL ?? "").origin },
			});
			expect(created.ok(), await created.text()).toBe(true);
			const { page } = user;
			await page.goto("/onboarding");
			await page.getByLabel(/full name/i).fill("Forced Org User");
			await page.getByRole("button", { name: /continue/i }).click();
			await page.getByRole("button", { name: /go to dashboard/i }).click();
			// Onboarding ends on /dashboard, which goes on into the org.
			await expect(page).toHaveURL(
				new RegExp(`/organizations/${slug}/dashboard$`),
				{ timeout: 15_000 },
			);
			await use({ ...user, slug });
		} finally {
			await user.cleanup();
		}
	},
});

test.describe("forced organizations — org-only, no personal workspace", () => {
	test.skip(!FORCED, 'organizationsMode is not "forced"');

	withOrgTest("/dashboard opens the org dashboard", async ({ withOrg }) => {
		const { page, slug } = withOrg;
		await page.goto("/dashboard");
		await expect(page).toHaveURL(
			new RegExp(`/organizations/${slug}/dashboard$`),
		);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	});

	withOrgTest("/chat opens the org chat", async ({ withOrg }) => {
		test.skip(...featureOff("aiChat"));
		const { page, slug } = withOrg;
		await page.goto("/chat");
		await expect(page).toHaveURL(new RegExp(`/organizations/${slug}/chat$`));
	});

	// Regression: /dashboard and /chat redirected behind their loading.tsx
	// boundaries — a 200 with a one-second meta refresh (axe meta-refresh).
	// The redirects now run in each route's own layout, above the restored
	// loading.tsx (route-skeletons.spec.ts).
	withOrgTest(
		"/dashboard, /chat, /crm and /choose-plan answer an HTTP redirect into the org",
		async ({ withOrg }) => {
			const { context, slug } = withOrg;
			const org = `^(https?://[^/]+)?/organizations/${slug}`;
			await expectHttpRedirect(
				context.request,
				"/dashboard?error=forbidden",
				new RegExp(`${org}/dashboard\\?error=forbidden$`),
			);
			if (config.features.aiChat) {
				await expectHttpRedirect(
					context.request,
					"/chat",
					new RegExp(`${org}/chat$`),
				);
			}
			if (config.features.crm) {
				await expectHttpRedirect(
					context.request,
					"/crm",
					new RegExp(`${org}/crm$`),
				);
			}
			// Forced mode bills organizations only.
			await expectHttpRedirect(
				context.request,
				"/choose-plan",
				new RegExp(`${org}/settings/billing$`),
			);
		},
	);

	// Old /notifications links open the bell on the dashboard — in the org.
	withOrgTest(
		"the old /notifications URL opens the bell in the org",
		async ({ withOrg, isMobile }) => {
			const { context, page, slug } = withOrg;
			await expectHttpRedirect(
				context.request,
				"/dashboard?notifications=open",
				new RegExp(`/organizations/${slug}/dashboard\\?notifications=open$`),
			);
			await page.goto("/notifications");
			await expect(page).toHaveURL(
				new RegExp(`/organizations/${slug}/dashboard$`),
			);
			const panel = isMobile
				? page.getByRole("dialog")
				: page.getByRole("menu");
			await expect(panel).toBeVisible({ timeout: 10_000 });
		},
	);

	withOrgTest("signing in lands in the org", async ({ withOrg, baseURL }) => {
		const { page, context, slug } = withOrg;
		await context.clearCookies();
		await context.addCookies([
			{ name: "fuutu.consent.v1", value: "granted", url: baseURL ?? "" },
		]);
		await page.goto("/auth/sign-in");
		await page.getByLabel("Email").fill(withOrg.email);
		await page.getByLabel("Password").fill("FreshPassword!2345");
		await page.getByRole("button", { name: "Sign in", exact: true }).click();
		await expect(page).toHaveURL(
			new RegExp(`/organizations/${slug}/dashboard$`),
			{ timeout: 15_000 },
		);
	});

	withOrgTest(
		"account settings stay open and show no personal Credits",
		async ({ withOrg }) => {
			test.skip(...featureOff("credits"));
			const { page } = withOrg;
			await page.goto("/settings?tab=credits");
			await expect(page).toHaveURL(/\/settings\?tab=credits$/);
			// No Credits tab: the settings fall back to the profile.
			await expect(page.getByRole("heading", { level: 1 })).toHaveText(
				/profile/i,
			);
			await expect(page.locator('a[href="/settings?tab=credits"]')).toHaveCount(
				0,
			);
			const credits = await page.goto("/settings/credits");
			expect(credits?.status()).toBe(404);
		},
	);

	withOrgTest(
		'the switcher never says "Personal Account"',
		async ({ withOrg, isMobile }) => {
			const { page } = withOrg;
			await page.goto("/settings");
			if (isMobile) {
				const context = page.getByTestId("mobile-context");
				await expect(context).toBeVisible();
				await expect(context).not.toHaveAttribute("data-context", "personal");
				await expect(context).not.toContainText(/personal account/i);
				return;
			}
			const trigger = page.getByTestId("org-switcher-trigger");
			await expect(trigger).toBeVisible();
			await expect(trigger).not.toHaveAttribute("data-context", "personal");
			await expect(trigger).not.toContainText(/personal account/i);
			await trigger.click();
			await expect(
				page.getByRole("menuitem", { name: /forced org/i }),
			).toBeVisible();
			await expect(page.getByRole("menu")).not.toContainText(
				/personal account/i,
			);
		},
	);
});
