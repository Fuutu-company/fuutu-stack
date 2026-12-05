import { config } from "@fuutu/config";
import type { Page } from "@playwright/test";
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
				data: { name: "Forced Gate Org", slug: `forced-gate-${Date.now()}` },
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
});
