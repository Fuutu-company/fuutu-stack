import { authConfig } from "@fuutu/auth/config";
import { paymentsConfig } from "@fuutu/payments/config";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";

/**
 * Org settings by role (settings-sections.ts): owners and admins see the
 * org's settings, every member sees "My membership"; a member's deep link
 * to an admin section lands on My membership — the nav and the route
 * guard read one registry.
 */

const PASSWORD = "DevPassword!2345";
const MEMBERSHIP = /\/organizations\/acme\/settings\/membership$/;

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
	if ((await links.count()) === 0) {
		await page
			.getByRole("button", { name: /^settings$/i })
			.first()
			.click();
	}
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
	test("sees every section, My membership first and the danger zone last", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "Sidebar is a sheet on mobile");
		await page.goto("/organizations/acme/settings/membership");
		await expect(page.getByTestId("membership-role")).toContainText(/owner/i);
		const links = await orgSettingsLinks(page, "acme", "danger");
		expect(links[0]).toBe("membership");
		expect(links).toEqual(
			expect.arrayContaining(["general", "members", "api-keys", "audit-log"]),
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

	test("the sidebar offers My membership only", async ({ isMobile }) => {
		test.skip(isMobile, "Sidebar is a sheet on mobile");
		await member.goto("/organizations/acme/dashboard");
		expect(await orgSettingsLinks(member, "acme", "membership")).toEqual([
			"membership",
		]);
	});

	test("My membership shows the member role", async () => {
		await member.goto("/organizations/acme/settings");
		await expect(member).toHaveURL(MEMBERSHIP);
		await expect(member.getByTestId("membership-role")).toContainText(
			/member/i,
		);
	});

	const ADMIN_URLS = [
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

	for (const url of ADMIN_URLS) {
		test(`a deep link to ${url} lands on My membership`, async () => {
			await member.goto(url);
			await expect(member).toHaveURL(MEMBERSHIP);
		});
	}

	test("the org dashboard links no admin section", async () => {
		await member.goto("/organizations/acme/dashboard");
		await expect(member.getByTestId("org-home")).toBeVisible({
			timeout: 15_000,
		});
		const hrefs = await member
			.getByTestId("org-home")
			.locator('a[href*="/settings/"]')
			.evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""));
		for (const href of hrefs) {
			expect(href).not.toMatch(
				/\/settings\/(general|members|billing|credits|api-keys|webhooks|audit-log|danger)(\/|\?|$)/,
			);
		}
	});

	test("the org home team card lists no other members (directory off)", async () => {
		test.skip(
			authConfig.organizations.memberDirectory,
			"The member directory is on: members may see the team",
		);
		await member.goto("/organizations/acme/dashboard");
		const team = member.getByTestId("org-home-team");
		await expect(team).toBeVisible({ timeout: 15_000 });
		await expect(team).toContainText(/member user|member@fuutu\.local/i);
		await expect(team).not.toContainText(/admin user|admin@fuutu\.local/i);
		await expect(team.getByTestId("org-home-team-count")).toBeVisible();
	});
});

test.describe("My membership — API keys and leaving", () => {
	test("a member lists and revokes only their own org keys", async ({
		browser,
		baseURL,
	}) => {
		const { context, page: member } = await signIn(
			browser,
			baseURL ?? "",
			"member@fuutu.local",
		);
		const headers = { origin: baseURL ?? "" };
		let keyId: string | undefined;
		try {
			const orgs = await member.request.get("/api/organizations");
			const acme = (
				(await orgs.json()) as { items: { slug: string; id: string }[] }
			).items.find((org) => org.slug === "acme");
			expect(acme).toBeTruthy();
			const name = `e2e-member-key-${Date.now()}`;
			const created = await member.request.post("/api/api-keys", {
				data: { name, organizationId: acme?.id, scopes: ["api"] },
				headers,
			});
			expect(created.ok(), await created.text()).toBe(true);
			keyId = ((await created.json()) as { id: string }).id;

			// Server-side: a member gets only the keys they created.
			const listed = await member.request.get(
				`/api/api-keys?organizationId=${acme?.id}&limit=100`,
			);
			const items = ((await listed.json()) as { items: { userId: string }[] })
				.items;
			const session = (await (
				await member.request.get("/api/auth/get-session")
			).json()) as { user: { id: string } };
			expect(items.length).toBeGreaterThan(0);
			expect(items.every((item) => item.userId === session.user.id)).toBe(true);

			await member.goto("/organizations/acme/settings/membership");
			const keys = member.locator("#my-api-keys");
			await expect(keys.getByText(name)).toBeVisible({ timeout: 10_000 });
		} finally {
			if (keyId) {
				const deleted = await member.request.delete(`/api/api-keys/${keyId}`, {
					headers,
				});
				expect(deleted.ok(), await deleted.text()).toBe(true);
			}
			await context.close();
		}
	});

	test("a member sees their own credits, no other member's history", async ({
		browser,
		baseURL,
	}) => {
		test.skip(...featureOff("credits"));
		const { context, page: member } = await signIn(
			browser,
			baseURL ?? "",
			"member@fuutu.local",
		);
		try {
			const orgs = await member.request.get("/api/organizations");
			const acme = (
				(await orgs.json()) as { items: { slug: string; id: string }[] }
			).items.find((org) => org.slug === "acme");
			const session = (await (
				await member.request.get("/api/auth/get-session")
			).json()) as { user: { id: string } };
			const history = await member.request.get(
				`/api/credits/history?organizationId=${acme?.id}&limit=100`,
			);
			expect(history.ok(), await history.text()).toBe(true);
			const { events } = (await history.json()) as {
				events: { actorUserId: string | null }[];
			};
			for (const event of events) {
				expect(event.actorUserId).toBe(session.user.id);
			}

			await member.goto("/organizations/acme/settings/membership");
			const card = member.getByTestId("membership-credits");
			await expect(card).toBeVisible({ timeout: 15_000 });
			await expect(card.getByRole("button")).toHaveCount(0);
			// Units are labelled and numbers grouped, never "454850 count".
			const pools = await card
				.getByText(/left for the organization/i)
				.allTextContents();
			expect(pools.length).toBeGreaterThan(0);
			for (const text of pools) {
				expect(text).not.toMatch(/\bcount\b/);
				expect(text).not.toMatch(/\d{4,}/);
			}
		} finally {
			await context.close();
		}
	});

	test("the only owner cannot leave", async ({ page }) => {
		await page.goto("/organizations/acme/settings/membership");
		const leave = page.getByTestId("membership-leave");
		await leave.getByRole("button", { name: /leave organization/i }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /leave organization/i })
			.click();
		await expect(leave.getByRole("alert")).toContainText(/only owner/i);
		await expect(page).toHaveURL(MEMBERSHIP);
	});

	test("a member leaves an organization from My membership", async ({
		browser,
		baseURL,
		page,
	}) => {
		const origin = baseURL ?? new URL(page.url()).origin;
		const org = await joinThrowawayOrg(browser, origin, page, "member");
		try {
			await page.goto(`/organizations/${org.slug}/settings/membership`);
			const leave = page.getByTestId("membership-leave");
			await leave.getByRole("button", { name: /leave organization/i }).click();
			await page
				.getByRole("dialog")
				.getByRole("button", { name: /leave organization/i })
				.click();
			await expect(page).toHaveURL(/\/organizations$/, { timeout: 15_000 });
			const after = await page.request.get(
				`/organizations/${org.slug}/dashboard`,
			);
			expect(after.status()).toBe(404);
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
			await page.goto(`/organizations/${org.slug}/settings/membership`);
			await expect(page.getByTestId("membership-role")).toContainText(/admin/i);
			const links = await orgSettingsLinks(page, org.slug, "general");
			expect(links).toEqual(
				expect.arrayContaining(["membership", "general", "members"]),
			);
			expect(links).not.toContain("danger");
			await page.goto(`/organizations/${org.slug}/settings/danger`);
			await expect(page).toHaveURL(
				new RegExp(`/organizations/${org.slug}/settings/membership$`),
			);
		} finally {
			await org.cleanup();
		}
	});
});
