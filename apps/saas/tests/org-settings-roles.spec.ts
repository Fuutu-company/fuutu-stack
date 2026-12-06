import { paymentsConfig } from "@fuutu/payments/config";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";

/**
 * Org settings by role (settings-sections.ts). Owner decision 2026-12-06:
 * a plain member uses the app and never configures it — no settings in
 * the nav, every settings URL answers a real 307 to the org home (the
 * (app) layout gate, before any HTML), and the settings procedures refuse
 * them. Owners and admins keep the settings; leaving an org lives on the
 * organizations list.
 */

const PASSWORD = "DevPassword!2345";
const ACME_HOME = /\/organizations\/acme\/dashboard$/;

async function signIn(
	browser: Browser,
	baseURL: string,
	email: string,
	password = PASSWORD,
): Promise<{ context: BrowserContext; page: Page }> {
	const context = await browser.newContext({
		baseURL,
		storageState: { cookies: [], origins: [] },
		reducedMotion: "reduce",
	});
	// Sign in over the API: the session cookie lands in this context.
	const signedIn = await context.request.post("/api/auth/sign-in/email", {
		data: { email, password },
		headers: { origin: new URL(baseURL).origin },
	});
	expect(signedIn.ok(), await signedIn.text()).toBe(true);
	const page = await context.newPage();
	return { context, page };
}

/**
 * Hrefs of the org settings links in the sidebar (group expanded). The
 * role loads client-side; `expectLast` waits until that section is listed.
 */
async function orgSettingsLinks(
	page: Page,
	slug: string,
	expectLast: string,
): Promise<string[]> {
	const prefix = `/organizations/${slug}/settings/`;
	const sidebar = page.locator('[data-sidebar="sidebar"]');
	const links = sidebar.locator(`a[href^="${prefix}"]`);
	// The group mounts once the role has loaded (a plain member gets none)
	// and opens itself on a settings route — wait for it before toggling.
	const group = sidebar.getByRole("button", { name: /^settings$/i }).first();
	await expect(group).toBeVisible({ timeout: 10_000 });
	if ((await links.count()) === 0) await group.click();
	await expect(sidebar.locator(`a[href="${prefix}${expectLast}"]`)).toBeVisible(
		{ timeout: 10_000 },
	);
	return (
		await links.evaluateAll((els) =>
			els.map((el) => el.getAttribute("href") ?? ""),
		)
	).map((href) => href.slice(prefix.length));
}

/**
 * A throwaway owner creates an org and the seeded admin (the signed-in
 * `page`) joins it with `role` — so tests can be an org admin or a plain
 * member without touching Acme. `cleanup` deletes org and owner and
 * restores the admin's active org.
 */
async function joinThrowawayOrg(
	browser: Browser,
	origin: string,
	page: Page,
	role: "admin" | "member",
): Promise<{ slug: string; cleanup: () => Promise<void> }> {
	const headers = { origin };
	const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
	const slug = `e2e-roles-${stamp}`;
	const email = `e2e-roles-owner-${stamp}@fuutu.local`;
	const ownerContext = await browser.newContext({
		baseURL: origin,
		storageState: { cookies: [], origins: [] },
	});
	const owner = ownerContext.request;
	let orgId: string | undefined;
	let userId: string | undefined;
	const session = await page.request.get(
		"/api/auth/get-session?disableCookieCache=true",
	);
	const activeOrgId =
		(
			(await session.json()) as {
				session?: { activeOrganizationId?: string | null };
			} | null
		)?.session?.activeOrganizationId ?? null;
	const cleanup = async () => {
		if (orgId) await owner.delete(`/api/organizations/${orgId}`, { headers });
		if (userId) {
			await page.request.delete(`/api/admin/users/${userId}`, {
				data: { reason: "E2E cleanup", confirmEmail: email },
				headers,
			});
		}
		await page.request.post(
			"/api/auth/organization/set-active?disableCookieCache=true",
			{ data: { organizationId: activeOrgId }, headers },
		);
		await ownerContext.close();
	};
	try {
		const signUp = await owner.post("/api/auth/sign-up/email", {
			data: { email, password: "OwnerPassword!2345", name: "E2E Owner" },
			headers,
		});
		expect(signUp.ok(), await signUp.text()).toBe(true);
		userId = ((await signUp.json()) as { user: { id: string } }).user.id;
		const created = await owner.post("/api/organizations", {
			data: { name: "Roles Labs", slug },
			headers,
		});
		expect(created.ok(), await created.text()).toBe(true);
		orgId = ((await created.json()) as { id: string }).id;
		const invited = await owner.post(
			`/api/organizations/${orgId}/members/invite`,
			{ data: { email: "admin@fuutu.local", role }, headers },
		);
		expect(invited.ok(), await invited.text()).toBe(true);
		const { id: invitationId } = (await invited.json()) as { id: string };
		const accepted = await page.request.post(
			"/api/auth/organization/accept-invitation",
			{ data: { invitationId }, headers },
		);
		expect(accepted.ok(), await accepted.text()).toBe(true);
	} catch (err) {
		await cleanup();
		throw err;
	}
	return { slug, cleanup };
}

test.describe("org settings — owner", () => {
	test("sees every section, General first and the danger zone last", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "Sidebar is a sheet on mobile");
		await page.goto("/organizations/acme/settings/general");
		const links = await orgSettingsLinks(page, "acme", "danger");
		expect(links[0]).toBe("general");
		expect(links).toEqual(
			expect.arrayContaining(["members", "api-keys", "audit-log"]),
		);
		expect(links.at(-1)).toBe("danger");
	});

	test("the settings index still lands on General", async ({ page }) => {
		await page.goto("/organizations/acme/settings");
		await expect(page).toHaveURL(/\/organizations\/acme\/settings\/general$/);
	});
});

test.describe("org settings — member", () => {
	let context: BrowserContext;
	let member: Page;

	test.beforeAll(async ({ browser, baseURL }) => {
		({ context, page: member } = await signIn(
			browser,
			baseURL ?? "",
			"member@fuutu.local",
		));
	});
	test.afterAll(async () => {
		await context?.close();
	});

	test("the sidebar offers the app only, no org settings", async ({
		isMobile,
	}) => {
		test.skip(isMobile, "Sidebar is a sheet on mobile");
		await member.goto("/organizations/acme/dashboard");
		await expect(member.getByTestId("org-home")).toBeVisible({
			timeout: 15_000,
		});
		const sidebar = member.locator('[data-sidebar="sidebar"]');
		await expect(
			sidebar.locator('a[href="/organizations/acme/dashboard"]').first(),
		).toBeVisible();
		await expect(
			sidebar.locator('a[href^="/organizations/acme/settings"]'),
		).toHaveCount(0);
		await expect(
			sidebar.getByRole("button", { name: /^settings$/i }),
		).toHaveCount(0);
	});

	const SETTINGS_URLS = [
		"/organizations/acme/settings",
		"/organizations/acme/settings/general",
		"/organizations/acme/settings/members",
		"/organizations/acme/settings/api-keys",
		"/organizations/acme/settings/audit-log",
		"/organizations/acme/settings/danger",
		...(featureOff("webhooks")[0]
			? []
			: ["/organizations/acme/settings/webhooks"]),
		...(featureOff("credits")[0]
			? []
			: ["/organizations/acme/settings/credits"]),
		...(paymentsConfig.billingAttachedTo === "organization"
			? ["/organizations/acme/settings/billing", "/organizations/acme/invoices"]
			: []),
	];

	for (const url of SETTINGS_URLS) {
		test(`${url} answers a real 307 to the org home`, async () => {
			// A real redirect status before any HTML — not a streamed
			// redirect inside a 200 (no flash of the settings shell).
			const response = await member.request.get(url, { maxRedirects: 0 });
			expect(response.status()).toBe(307);
			expect(response.headers().location ?? "").toMatch(ACME_HOME);
			await member.goto(url);
			await expect(member).toHaveURL(ACME_HOME);
		});
	}

	test("the org home shows no team, billing, credits, API or settings", async () => {
		await member.goto("/organizations/acme/dashboard");
		const home = member.getByTestId("org-home");
		await expect(home).toBeVisible({ timeout: 15_000 });
		await expect(member.getByTestId("org-home-team")).toHaveCount(0);
		await expect(home.locator('a[href*="/settings"]')).toHaveCount(0);
		await expect(home.locator('a[href*="/invoices"]')).toHaveCount(0);
		await expect(home.locator('[data-slot="area-tile"]')).toHaveCount(0);
	});

	test("the full-org read lists only the member themselves", async () => {
		const session = (await (
			await member.request.get("/api/auth/get-session")
		).json()) as { user: { id: string } };
		const response = await member.request.get(
			"/api/auth/organization/get-full-organization?organizationSlug=acme",
		);
		expect(response.ok(), await response.text()).toBe(true);
		const org = (await response.json()) as {
			members: { userId: string }[];
			invitations?: unknown[];
		};
		expect(org.members.map((m) => m.userId)).toEqual([session.user.id]);
		expect(org.invitations ?? []).toEqual([]);
	});

	test("the settings API refuses a member", async ({ baseURL }) => {
		const headers = { origin: baseURL ?? "" };
		const orgs = await member.request.get("/api/organizations");
		const acme = (
			(await orgs.json()) as { items: { slug: string; id: string }[] }
		).items.find((org) => org.slug === "acme");
		expect(acme).toBeTruthy();
		const id = acme?.id ?? "";
		const refused = [
			await member.request.get(`/api/organizations/${id}/members`),
			await member.request.get(`/api/api-keys?organizationId=${id}`),
			await member.request.post("/api/api-keys", {
				data: { name: "e2e-member", organizationId: id, scopes: ["api"] },
				headers,
			}),
			await member.request.get(`/api/credits/balance?organizationId=${id}`),
		];
		for (const response of refused) {
			expect(response.status(), response.url()).toBe(403);
		}
	});
});

test.describe("leaving an organization (organizations list)", () => {
	test("the only owner cannot leave", async ({ page }) => {
		await page.goto("/organizations");
		await page.getByTestId("org-leave-acme").click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /leave organization/i })
			.click();
		await expect(
			page.locator("[data-sonner-toast]").filter({ hasText: /only owner/i }),
		).toBeVisible();
		await expect(page.getByTestId("org-card-acme")).toBeVisible();
	});

	test("a member leaves an organization from the list", async ({
		browser,
		baseURL,
		page,
	}) => {
		const origin = baseURL ?? new URL(page.url()).origin;
		const org = await joinThrowawayOrg(browser, origin, page, "member");
		try {
			await page.goto("/organizations");
			await page.getByTestId(`org-leave-${org.slug}`).click();
			await page
				.getByRole("dialog")
				.getByRole("button", { name: /leave organization/i })
				.click();
			await expect(page.getByTestId(`org-card-${org.slug}`)).toHaveCount(0, {
				timeout: 15_000,
			});
			// A former member is sent home with the "access lost" notice.
			const after = await page.request.get(
				`/organizations/${org.slug}/dashboard`,
				{ maxRedirects: 0 },
			);
			expect(after.status()).toBe(307);
			expect(after.headers().location ?? "").not.toContain(
				`/organizations/${org.slug}`,
			);
		} finally {
			await org.cleanup();
		}
	});
});

test.describe("org settings — org admin", () => {
	test("an admin sees every section but the danger zone", async ({
		browser,
		baseURL,
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "Sidebar is a sheet on mobile");
		const origin = baseURL ?? new URL(page.url()).origin;
		const org = await joinThrowawayOrg(browser, origin, page, "admin");
		try {
			await page.goto(`/organizations/${org.slug}/settings`);
			await expect(page).toHaveURL(
				new RegExp(`/organizations/${org.slug}/settings/general$`),
			);
			const links = await orgSettingsLinks(page, org.slug, "general");
			expect(links).toEqual(expect.arrayContaining(["general", "members"]));
			expect(links).not.toContain("danger");
			const danger = await page.request.get(
				`/organizations/${org.slug}/settings/danger`,
				{ maxRedirects: 0 },
			);
			expect(danger.status()).toBe(307);
			expect(danger.headers().location ?? "").toMatch(
				new RegExp(`/organizations/${org.slug}/dashboard$`),
			);
		} finally {
			await org.cleanup();
		}
	});
});
