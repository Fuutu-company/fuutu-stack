import { paymentsConfig } from "@fuutu/payments/config";
import { expect, test } from "./fixtures";
import { createFreshUser } from "./fresh-user";
import { enCopy, orgSettingsCopy, saasPlanCtaLabels } from "./kit-catalog";
import { createThrowawayOrg } from "./throwaway-org";

const MEMBER_EMAIL = "member@fuutu.local";

test.describe("admin user management", () => {
	// The tests change the same seeded user (name, ban, impersonation).
	test.describe.configure({ mode: "serial" });

	test("/admin redirects to the users page server-side", async ({ page }) => {
		const response = await page.request.get("/admin", { maxRedirects: 0 });
		expect(response.status()).toBeGreaterThanOrEqual(300);
		expect(response.status()).toBeLessThan(400);
		expect(response.headers().location).toMatch(/\/admin\/users$/);

		await page.goto("/admin");
		await expect(page).toHaveURL(/\/admin\/users$/);
		await expect(
			page.getByRole("heading", { level: 1, name: /^users$/i }),
		).toBeAttached({ timeout: 10_000 });
	});

	test("admin users page renders with user list table", async ({ page }) => {
		await page.goto("/admin/users");
		await expect(page).not.toHaveURL(/\/auth\/sign-in/);

		await expect(
			page.getByRole("columnheader", { name: /user/i }).first(),
		).toBeVisible({ timeout: 10_000 });
		await expect(
			page.getByRole("columnheader", { name: /role/i }),
		).toBeVisible();
		await expect(
			page.getByRole("columnheader", { name: /status/i }),
		).toBeVisible();
	});

	test("lists seeded users and searches them via the URL", async ({ page }) => {
		await page.goto("/admin/users");
		await expect(
			page.getByRole("link", { name: /admin@fuutu\.local/ }),
		).toBeVisible({ timeout: 10_000 });
		await expect(
			page.getByRole("link", { name: /member@fuutu\.local/ }),
		).toBeVisible();

		await page
			.getByRole("searchbox", { name: /search users/i })
			.fill("member@");
		await expect(page).toHaveURL(/q=member%40/);
		await expect(
			page.getByRole("link", { name: /admin@fuutu\.local/ }),
		).toBeHidden();
		await expect(
			page.getByRole("link", { name: /member@fuutu\.local/ }),
		).toBeVisible();
	});

	test("user detail renders profile, badges and sections", async ({ page }) => {
		await page.goto("/admin/users?q=member@");
		await page.getByRole("link", { name: /member@fuutu\.local/ }).click();
		await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/);

		await expect(
			page.getByRole("heading", { level: 2, name: /member user/i }),
		).toBeVisible({ timeout: 10_000 });
		await expect(page.getByText(MEMBER_EMAIL).first()).toBeVisible();
		await expect(
			page.getByText("Active", { exact: true }).first(),
		).toBeVisible();
		for (const tab of [
			/^overview/i,
			/^sessions/i,
			/^organizations/i,
			/^billing/i,
			/^api keys/i,
			/^activity/i,
		]) {
			await expect(page.getByRole("tab", { name: tab })).toBeVisible();
		}
		await expect(page.getByText(/sign-in methods/i)).toBeVisible();
	});

	test("admin cannot act on their own account", async ({ page }) => {
		await page.goto("/admin/users?q=admin@");
		await page.getByRole("link", { name: /admin@fuutu\.local/ }).click();
		await page.getByRole("button", { name: /^actions$/i }).click();
		await expect(page.getByRole("menuitem", { name: /^ban/i })).toBeDisabled();
		await expect(
			page.getByRole("menuitem", { name: /^impersonate/i }),
		).toBeDisabled();
		await expect(
			page.getByRole("menuitem", { name: /delete user/i }),
		).toBeDisabled();
	});

	test("admin can edit a user's name", async ({ page }) => {
		await page.goto("/admin/users?q=member@");
		await page.getByRole("link", { name: /member@fuutu\.local/ }).click();
		await expect(
			page.getByRole("heading", { level: 2, name: /member user/i }),
		).toBeVisible({ timeout: 10_000 });

		const rename = async (name: string) => {
			await page.getByRole("button", { name: /^actions$/i }).click();
			await page.getByRole("menuitem", { name: /edit name or email/i }).click();
			const dialog = page.getByRole("dialog");
			await dialog.getByLabel("Name").fill(name);
			await dialog.getByRole("button", { name: /save changes/i }).click();
			await expect(page.getByRole("heading", { level: 2, name })).toBeVisible({
				timeout: 10_000,
			});
		};

		await rename("Member Renamed");
		// Restore the seeded name for test isolation.
		await rename("Member User");
	});

	test("admin can ban with a reason and unban, status badge updates", async ({
		page,
	}) => {
		await page.goto("/admin/users?q=member@");
		await page.getByRole("link", { name: /member@fuutu\.local/ }).click();
		await expect(page.getByText("Active", { exact: true }).first()).toBeVisible(
			{
				timeout: 10_000,
			},
		);

		await page.getByRole("button", { name: /^actions$/i }).click();
		await page.getByRole("menuitem", { name: /^ban/i }).click();
		const dialog = page.getByRole("dialog");
		const confirm = dialog.getByRole("button", { name: /^ban user$/i });
		await expect(confirm).toBeDisabled();
		await dialog.getByLabel("Reason").fill("E2E ban check");
		await confirm.click();

		await expect(page.getByText("Banned permanently.")).toBeVisible({
			timeout: 10_000,
		});
		await expect(page.getByText("Reason: E2E ban check")).toBeVisible();
		await expect(
			page.getByText("Banned", { exact: true }).first(),
		).toBeVisible();

		// Restore the original state for test isolation.
		await page.getByRole("button", { name: /^actions$/i }).click();
		await page.getByRole("menuitem", { name: /^unban/i }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /^unban user$/i })
			.click();
		await expect(page.getByText("Banned permanently.")).toBeHidden({
			timeout: 10_000,
		});
		await expect(
			page.getByText("Active", { exact: true }).first(),
		).toBeVisible();
	});

	// Regression (QA N8): deleting a sole owner showed the generic conflict
	// toast ("…for example an email already in use or…").
	test("deleting a sole owner names their organization and asks to transfer ownership first", async ({
		page,
		browser,
		baseURL,
		request,
	}) => {
		const owner = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
			const orgName = `Soleorg ${suffix}`;
			const created = await owner.context.request.post("/api/organizations", {
				data: { name: orgName, slug: `e2e-sole-${suffix}` },
				headers: { origin: new URL(baseURL ?? "").origin },
			});
			expect(created.ok(), await created.text()).toBe(true);
			const session = await owner.context.request.get("/api/auth/get-session");
			const userId = ((await session.json()) as { user: { id: string } }).user
				.id;

			await page.goto(`/admin/users/${userId}`);
			await page.getByRole("button", { name: /^actions$/i }).click();
			await page.getByRole("menuitem", { name: /^delete user/i }).click();
			const dialog = page.getByRole("dialog");
			await dialog.getByLabel(/type .* to confirm/i).fill(owner.email);
			await dialog.getByLabel("Reason").fill("E2E sole owner check");
			await dialog.getByRole("button", { name: /^delete user$/i }).click();

			const toast = page.locator("[data-sonner-toast]").filter({
				hasText: /only owner/i,
			});
			await expect(toast).toBeVisible({ timeout: 10_000 });
			await expect(toast).toContainText(orgName);
			await expect(toast).toContainText(/transfer ownership/i);
			await expect(
				page.getByText(/that conflicts with the current state/i),
			).toHaveCount(0);
		} finally {
			await owner.cleanup();
		}
	});

	test("user billing lists the organizations the user pays through", async ({
		page,
	}) => {
		// Regression: the tab said "No purchases" for the owner of a paid org.
		await page.goto("/admin/users?q=admin@");
		await page.getByRole("link", { name: /admin@fuutu\.local/ }).click();
		await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/);
		await page.getByRole("tab", { name: /^billing/i }).click();

		const acme = page.getByRole("listitem", { name: "Acme" });
		await expect(acme).toBeVisible({ timeout: 10_000 });
		await expect(acme.getByRole("link", { name: "Acme" })).toHaveAttribute(
			"href",
			/\/admin\/organizations\/[^/]+$/,
		);
		// The seeded Acme subscription, with its plan.
		await expect(acme.getByRole("table")).toBeVisible();
		await expect(acme.getByText(/^subscription$/i).first()).toBeVisible();
		await expect(
			page.getByRole("heading", {
				name: /personal subscriptions and purchases/i,
			}),
		).toBeVisible();
	});

	test("impersonation shows the banner and stop returns to the user detail", async ({
		page,
	}) => {
		// A refetch of admin queries with the impersonated cookie would answer
		// 403 before the navigation — nothing may fail on the way.
		const forbidden: string[] = [];
		page.on("response", (response) => {
			if (response.status() === 403) forbidden.push(response.url());
		});
		await page.goto("/admin/users?q=member@");
		await page.getByRole("link", { name: /member@fuutu\.local/ }).click();
		await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/);
		await expect(page.getByText(MEMBER_EMAIL).first()).toBeVisible({
			timeout: 10_000,
		});
		const detailUrl = page.url();

		await page.getByRole("button", { name: /^actions$/i }).click();
		await page.getByRole("menuitem", { name: /^impersonate/i }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Reason").fill("E2E impersonation check");
		await dialog.getByRole("button", { name: /^impersonate$/i }).click();

		await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 });
		const banner = page.getByRole("status").filter({
			hasText: /you are impersonating/i,
		});
		await expect(banner).toBeVisible({ timeout: 10_000 });
		await expect(banner).toContainText(MEMBER_EMAIL);
		expect(forbidden).toEqual([]);

		// The admin area stays closed while impersonating.
		await page.goto("/admin/users");
		await expect(page).toHaveURL(/\/dashboard/);

		await banner.getByRole("button", { name: /stop impersonating/i }).click();
		await expect(page).toHaveURL(detailUrl, { timeout: 15_000 });
		await expect(
			page.getByRole("heading", { level: 2, name: /member user/i }),
		).toBeVisible({ timeout: 10_000 });
		await expect(
			page.getByRole("status").filter({ hasText: /you are impersonating/i }),
		).toBeHidden();
	});

	test("onboarding tells support the name step is closed while impersonating", async ({
		page,
		browser,
		baseURL,
		request,
	}) => {
		// Only a user who has not finished onboarding sees the wizard.
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			await page.goto(`/admin/users?q=${encodeURIComponent(user.email)}`);
			await page.getByRole("link", { name: user.email }).click();
			await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/);
			await page.getByRole("button", { name: /^actions$/i }).click();
			await page.getByRole("menuitem", { name: /^impersonate/i }).click();
			const dialog = page.getByRole("dialog");
			await dialog.getByLabel("Reason").fill("E2E onboarding check");
			await dialog.getByRole("button", { name: /^impersonate$/i }).click();
			await expect(page).toHaveURL(/\/dashboard|\/onboarding/, {
				timeout: 15_000,
			});

			// The name update would answer 403 (IMPERSONATION_FORBIDDEN).
			const updateUser: string[] = [];
			page.on("request", (request) => {
				if (request.url().includes("/api/auth/update-user")) {
					updateUser.push(request.url());
				}
			});
			await page.goto("/onboarding");
			// Streaming SSR briefly keeps a hidden copy of the step in React's
			// `<div hidden id="S:…">` — role locators and the visible filter skip it.
			const reason = /can't change this user's name while impersonating/i;
			await expect(
				page.getByText(reason).filter({ visible: true }),
			).toBeVisible({
				timeout: 10_000,
			});
			const fullName = page.getByRole("textbox", { name: /full name/i });
			await expect(fullName).toBeDisabled();
			await expect(fullName).toHaveAccessibleDescription(reason);
			await expect(
				page.getByRole("button", { name: /continue/i }),
			).toBeDisabled();
			expect(updateUser).toEqual([]);

			const banner = page.getByRole("status").filter({
				hasText: /you are impersonating/i,
			});
			await banner.getByRole("button", { name: /stop impersonating/i }).click();
			await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/, {
				timeout: 15_000,
			});
		} finally {
			await user.cleanup();
		}
	});

	test("billing and API-key creation are closed up front while impersonating", async ({
		page,
		browser,
		baseURL,
	}) => {
		// A plain Acme member sees no org billing (org settings by role), so
		// the impersonated member owns a throwaway org of their own.
		const origin = new URL(baseURL ?? "").origin;
		const memberContext = await browser.newContext({
			baseURL,
			storageState: { cookies: [], origins: [] },
		});
		const signedIn = await memberContext.request.post(
			"/api/auth/sign-in/email",
			{
				data: { email: "member@fuutu.local", password: "DevPassword!2345" },
				headers: { origin },
			},
		);
		expect(signedIn.ok(), await signedIn.text()).toBe(true);
		const slug = `e2e-impersonation-${Date.now()}`;
		const org = await createThrowawayOrg({
			browser,
			baseURL: baseURL ?? "",
			admin: page.request,
			name: "E2E Impersonation",
			slug,
			coOwner: { request: memberContext.request, email: "member@fuutu.local" },
		});
		try {
			await page.goto("/admin/users?q=member@");
			await page.getByRole("link", { name: /member@fuutu\.local/ }).click();
			await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/);
			await page.getByRole("button", { name: /^actions$/i }).click();
			await page.getByRole("menuitem", { name: /^impersonate/i }).click();
			const dialog = page.getByRole("dialog");
			await dialog.getByLabel("Reason").fill("E2E billing check");
			await dialog.getByRole("button", { name: /^impersonate$/i }).click();
			await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 });

			// The API refuses these (denyImpersonation) — the UI says so before
			// anyone clicks, instead of a generic "Checkout failed".
			const reason = /not available while you're signed in as this user/i;
			await page.goto(`/organizations/${slug}/settings/billing`);
			await expect(page.getByText(reason).first()).toBeVisible({
				timeout: 10_000,
			});
			// Every plan CTA (upgrade or downgrade) and the portal are closed.
			const planCtas = page.getByRole("button", {
				name: new RegExp(
					`^(${saasPlanCtaLabels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`,
				),
			});
			await expect(planCtas.first()).toBeVisible();
			for (const cta of await planCtas.all()) {
				await expect(cta).toBeDisabled();
			}
			// A fresh org has no subscription, so usually no portal button.
			for (const portal of await page
				.getByRole("button", { name: orgSettingsCopy("billingManagePortal") })
				.all()) {
				await expect(portal).toBeDisabled();
			}

			await page.goto("/settings/api-keys");
			await expect(page.getByText(reason).first()).toBeVisible({
				timeout: 10_000,
			});
			await expect(
				page.getByRole("button", { name: /create api key/i }).first(),
			).toBeDisabled();

			const banner = page.getByRole("status").filter({
				hasText: /you are impersonating/i,
			});
			await banner.getByRole("button", { name: /stop impersonating/i }).click();
			await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/, {
				timeout: 15_000,
			});
		} finally {
			await org.cleanup();
			await memberContext.close();
		}
	});

	test.describe("without the admin session cookie", () => {
		// Its sign-out ends every session of the browser (multi-session) —
		// an own admin sign-in keeps the shared storage-state session alive.
		test.use({ storageState: { cookies: [], origins: [] } });

		test("stop signs the impersonation out", async ({ page }) => {
			await page.goto("/auth/sign-in");
			await page.getByLabel("Email").fill("admin@fuutu.local");
			await page.getByLabel("Password").fill("DevPassword!2345");
			await page.getByRole("button", { name: "Sign in", exact: true }).click();
			await page.waitForURL(/\/dashboard|\/onboarding/, { timeout: 30_000 });

			await page.goto("/admin/users?q=member@");
			await page.getByRole("link", { name: /member@fuutu\.local/ }).click();
			await expect(page).toHaveURL(/\/admin\/users\/[^/]+$/);
			await page.getByRole("button", { name: /^actions$/i }).click();
			await page.getByRole("menuitem", { name: /^impersonate/i }).click();
			const dialog = page.getByRole("dialog");
			await dialog
				.getByLabel("Reason")
				.fill("E2E impersonation sign-out check");
			await dialog.getByRole("button", { name: /^impersonate$/i }).click();

			await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 });
			const banner = page.getByRole("status").filter({
				hasText: /you are impersonating/i,
			});
			await expect(banner).toBeVisible({ timeout: 10_000 });

			// Better Auth can no longer restore the admin: its cookie is gone.
			const adminCookie = (await page.context().cookies()).find((cookie) =>
				cookie.name.endsWith(".admin_session"),
			);
			expect(adminCookie).toBeDefined();
			await page.context().clearCookies({ name: adminCookie?.name });

			await banner.getByRole("button", { name: /stop impersonating/i }).click();
			await expect(page).toHaveURL(/\/auth\/sign-in/, { timeout: 15_000 });
			await page.goto("/dashboard");
			await expect(page).toHaveURL(/\/auth\/sign-in/);
		});
	});

	test("Better Auth admin endpoints are closed to direct HTTP", async ({
		request,
	}) => {
		const res = await request.post("/api/auth/admin/list-users", { data: {} });
		expect(res.status()).toBe(404);
	});
});

test.describe("admin organizations", () => {
	test("lists organizations and searches them via the URL", async ({
		page,
	}) => {
		await page.goto("/admin/organizations");
		await expect(page).not.toHaveURL(/\/auth\/sign-in/);
		await expect(
			page.getByRole("columnheader", { name: /organization/i }),
		).toBeVisible({ timeout: 10_000 });
		await expect(page.getByRole("link", { name: /acme/i })).toBeVisible();

		const search = page.getByRole("searchbox", {
			name: /search organizations/i,
		});
		await search.fill("no-such-org-xyz");
		await expect(page).toHaveURL(/q=no-such-org-xyz/);
		await expect(page.getByText("No organizations found.")).toBeVisible({
			timeout: 10_000,
		});

		await search.fill("acm");
		await expect(page).toHaveURL(/q=acm/);
		await expect(page.getByRole("link", { name: /acme/i })).toBeVisible({
			timeout: 10_000,
		});
	});

	test("organization detail renders members, tabs and user links", async ({
		page,
	}) => {
		await page.goto("/admin/organizations?q=acme");
		await page.getByRole("link", { name: /acme/i }).first().click();
		await expect(page).toHaveURL(/\/admin\/organizations\/[^/]+$/);

		await expect(
			page.getByRole("heading", { level: 2, name: /^acme$/i }),
		).toBeVisible({ timeout: 10_000 });
		for (const tab of [
			/^members/i,
			/^invitations/i,
			/^billing/i,
			/^api keys/i,
			/^activity/i,
		]) {
			await expect(page.getByRole("tab", { name: tab })).toBeVisible();
		}
		const memberLink = page.getByRole("link", { name: /member@fuutu\.local/ });
		await expect(memberLink).toBeVisible();
		await expect(memberLink).toHaveAttribute("href", /\/admin\/users\/.+/);
		await expect(page.getByRole("link", { name: /^users$/i })).toHaveCount(1);
	});

	test("admin resends and cancels a pending invitation", async ({ page }) => {
		const inviteEmail = `admin-e2e-${Date.now()}@fuutu.local`;

		// A pending invitation through the regular organization flow.
		await page.goto("/organizations/acme/settings/members");
		const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
		await expect(emailInput).toBeVisible({ timeout: 10_000 });
		await emailInput.fill(inviteEmail);
		await page.getByRole("button", { name: /^invite$/i }).click();
		// In the members list, not the "Invitation sent to …" toast.
		await expect(page.locator("main").getByText(inviteEmail)).toBeVisible({
			timeout: 10_000,
		});

		await page.goto("/admin/organizations?q=acme");
		await page.getByRole("link", { name: /acme/i }).first().click();
		await page.getByRole("tab", { name: /^invitations/i }).click();
		const row = page.getByRole("row").filter({ hasText: inviteEmail });
		await expect(row).toBeVisible({ timeout: 10_000 });

		await row.getByRole("button", { name: /^resend$/i }).click();
		await expect(page.getByText("Invitation sent again.")).toBeVisible({
			timeout: 10_000,
		});

		await row.getByRole("button", { name: /^cancel$/i }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /^cancel invitation$/i })
			.click();
		await expect(row).toBeHidden({ timeout: 10_000 });
	});
});

test.describe("admin audit logs", () => {
	test("filters by action prefix through the URL and links targets", async ({
		page,
	}) => {
		await page.goto("/admin/audit-logs");
		await expect(page.getByLabel("Action starts with")).toBeVisible({
			timeout: 10_000,
		});
		await expect(page.getByRole("row").nth(1)).toBeVisible({
			timeout: 10_000,
		});

		await page.getByLabel("Action starts with").fill("org.created");
		await expect(page).toHaveURL(/action=org\.created/);
		// The event cell shows the sentence and the id below it.
		await expect(
			page
				.getByRole("cell", { name: /created the organization.* org\.created/ })
				.first(),
		).toBeVisible({ timeout: 10_000 });
		await expect(
			page.getByRole("cell", { name: /auth\.session\.created/ }),
		).toHaveCount(0);
		await expect(
			page.getByRole("link", { name: /^[0-9a-z-]{8}$/ }).first(),
		).toHaveAttribute("href", /\/admin\/(organizations|users)\//);

		await page.getByLabel("Action starts with").fill("no.such.action");
		await expect(page.getByText("No audit logs.")).toBeVisible({
			timeout: 10_000,
		});

		await page.getByRole("button", { name: /clear filters/i }).click();
		await expect(page).not.toHaveURL(/action=/);
	});

	test("finds a failed sign-in by category and outcome, and exports the view", async ({
		page,
		playwright,
		baseURL,
	}) => {
		// A failed sign-in from another client (no session).
		const anonymous = await playwright.request.newContext({ baseURL });
		await anonymous.post("/api/auth/sign-in/email", {
			data: { email: "admin@fuutu.local", password: "not-the-password-1" },
			headers: { origin: baseURL ?? "" },
		});
		await anonymous.dispose();

		await page.goto("/admin/audit-logs");
		await page.getByRole("combobox", { name: "Category" }).click();
		await page.getByRole("option", { name: "Sign-in" }).click();
		await page.getByRole("combobox", { name: "Outcome" }).click();
		await page.getByRole("option", { name: "Failed" }).click();
		await expect(page).toHaveURL(/category=auth/);
		await expect(page).toHaveURL(/outcome=failure/);
		const row = page
			.getByRole("row", { name: /Failed sign-in attempt/ })
			.first();
		await expect(row).toBeVisible({ timeout: 10_000 });
		// The email is never stored — only a keyed hash of it.
		await expect(row).not.toContainText("admin@fuutu.local");

		const [download] = await Promise.all([
			page.waitForEvent("download"),
			page.getByTestId("audit-log-export").click(),
		]);
		expect(download.suggestedFilename()).toMatch(/^audit-log-.*\.csv$/);
	});
});

test.describe("admin audit log dates", () => {
	// Regression (QA B17b): From after To silently showed no rows.
	test("a From date after the To date says so", async ({ page }) => {
		await page.goto("/admin/audit-logs");
		// Rows come from the client query: the filters are live (hydrated).
		await expect(page.getByRole("row").nth(1)).toBeVisible({
			timeout: 10_000,
		});
		const from = page.getByLabel(
			enCopy("saas/admin.json", "admin.auditLogs.filters.from"),
			{ exact: true },
		);
		const to = page.getByLabel(
			enCopy("saas/admin.json", "admin.auditLogs.filters.to"),
			{ exact: true },
		);
		await from.fill("2026-12-05");
		// Each date is committed to the URL — wait before the next one.
		await expect(page).toHaveURL(/from=2026-12-05/);
		await to.fill("2026-12-01");
		await expect(page).toHaveURL(/to=2026-12-01/);
		await expect(
			page.getByText(enCopy("saas/audit.json", "audit.view.dateRangeInvalid")),
		).toBeVisible();
		await expect(to).toHaveAttribute("aria-invalid", "true");
	});
});

test.describe("admin manual billing", () => {
	test.skip(
		!paymentsConfig.manualBilling.enabled,
		"paymentsConfig.manualBilling is off",
	);

	// Regression (QA B17a): a typed past end date made "Assign plan" do
	// nothing, without a word.
	test("a typed past end date says so instead of doing nothing", async ({
		page,
	}) => {
		const copy = (key: string) =>
			enCopy("saas/admin.json", `admin.manualBilling.plan.${key}`);
		await page.goto("/admin/users?q=member@");
		await page.getByRole("link", { name: /member@fuutu\.local/ }).click();
		await page.getByRole("tab", { name: /^billing/i }).click();
		await page.getByRole("button", { name: copy("assign") }).click();
		const dialog = page.getByRole("dialog");
		const endsOn = dialog.getByLabel(copy("endsAt"), { exact: true });
		await endsOn.fill("2020-01-01");

		await expect(dialog.getByText(copy("endsAtPast"))).toBeVisible();
		await expect(endsOn).toHaveAttribute("aria-invalid", "true");
		await expect(
			dialog.getByRole("button", { name: copy("assignConfirm") }),
		).toBeDisabled();
	});
});

test.describe("admin audit-log erasure", () => {
	test("the dialog checks its input and shows a zero count without erasing", async ({
		page,
	}) => {
		await page.goto("/admin/audit-logs");
		await page.getByTestId("audit-erase-open").click();
		const dialog = page.getByTestId("audit-erase");
		const preview = dialog.getByTestId("audit-erase-preview");
		await expect(preview).toBeDisabled();

		// Not an address: an error, and no preview yet.
		await dialog.getByLabel("Email address").fill("not-an-email");
		await dialog.getByLabel("Reason").fill("Erasure request #e2e");
		await expect(
			dialog.getByText("Enter a valid email address."),
		).toBeVisible();
		await expect(preview).toBeDisabled();

		// Nobody stored under this address: nothing to confirm.
		await dialog
			.getByLabel("Email address")
			.fill(`nobody-${Date.now()}@fuutu.local`);
		await preview.click();
		await expect(dialog.getByTestId("audit-erase-count")).toHaveAttribute(
			"data-rows",
			"0",
		);
		await expect(
			dialog.getByText("No audit entry contains this data"),
		).toBeVisible();
		await expect(dialog.getByTestId("audit-erase-confirm")).toBeDisabled();

		// Back keeps what was typed; cancel closes.
		await dialog.getByRole("button", { name: "Back" }).click();
		await expect(dialog.getByLabel("Reason")).toHaveValue(
			"Erasure request #e2e",
		);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toBeHidden();
	});

	test("erases an invitee's email after a preview and a confirm step", async ({
		page,
	}) => {
		const inviteEmail = `erase-e2e-${Date.now()}@fuutu.local`;
		await page.goto("/organizations/acme/settings/members");
		const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
		await expect(emailInput).toBeVisible({ timeout: 10_000 });
		await emailInput.fill(inviteEmail);
		await page.getByRole("button", { name: /^invite$/i }).click();
		// In the members list, not the "Invitation sent to …" toast.
		await expect(page.locator("main").getByText(inviteEmail)).toBeVisible({
			timeout: 10_000,
		});

		await page.goto("/admin/audit-logs?action=org.invitation.created");
		// Audit writes are batched: wait until the invitation row is stored.
		await expect(async () => {
			await page.reload();
			await expect(
				page.getByRole("row").filter({ hasText: inviteEmail }).first(),
			).toBeVisible({ timeout: 2_000 });
		}).toPass({ timeout: 15_000 });

		await page.getByTestId("audit-erase-open").click();
		const dialog = page.getByTestId("audit-erase");
		await dialog.getByLabel("Email address").fill(inviteEmail.toUpperCase());
		await dialog.getByLabel("Reason").fill("Erasure request #e2e");
		await dialog.getByTestId("audit-erase-preview").click();

		await expect(
			dialog.getByRole("heading", { name: "Confirm erasure" }),
		).toBeVisible();
		const count = dialog.getByTestId("audit-erase-count");
		await expect(count).toHaveAttribute("data-rows", "1");
		await expect(count).toContainText("1 audit entry contains this data");

		await dialog.getByTestId("audit-erase-confirm").click();
		await expect(
			page.getByText("Personal data erased from 1 audit entry."),
		).toBeVisible({ timeout: 10_000 });
		await expect(dialog).toBeHidden();

		// The invitation row stays, without the email.
		await page.reload();
		await expect(page.getByRole("row").nth(1)).toBeVisible({
			timeout: 10_000,
		});
		await expect(page.getByText(inviteEmail)).toHaveCount(0);

		// The request itself is audited — reason and count, not the address.
		await page.goto("/admin/audit-logs?action=admin.audit.erase");
		const erased = page
			.getByRole("row")
			.filter({ hasText: "Erasure request #e2e" });
		await expect(async () => {
			await page.reload();
			await expect(erased.first()).toBeVisible({ timeout: 2_000 });
		}).toPass({ timeout: 15_000 });
		await expect(erased.first()).not.toContainText(inviteEmail);

		// Cleanup: cancel the pending invitation.
		await page.goto("/admin/organizations?q=acme");
		await page.getByRole("link", { name: /acme/i }).first().click();
		await page.getByRole("tab", { name: /^invitations/i }).click();
		const row = page.getByRole("row").filter({ hasText: inviteEmail });
		await row.getByRole("button", { name: /^cancel$/i }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /^cancel invitation$/i })
			.click();
		await expect(row).toBeHidden({ timeout: 10_000 });
	});
});

test.describe("admin system status", () => {
	test("renders database, providers, jobs, flags and versions", async ({
		page,
	}) => {
		await page.goto("/admin/system");
		await expect(page.getByText("Reachable")).toBeVisible({ timeout: 10_000 });
		for (const heading of [
			"Database",
			"Versions",
			"Providers",
			"Scheduled jobs",
			"Feature flags",
		]) {
			await expect(
				page.getByRole("heading", { level: 3, name: heading }),
			).toBeVisible();
		}
		await expect(page.getByText("webhook-retry")).toBeVisible();
		await expect(page.getByText("organizationsMode")).toBeVisible();
	});
});
