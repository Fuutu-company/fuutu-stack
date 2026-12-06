import { authConfig } from "@fuutu/auth/config";
import { config } from "@fuutu/config";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
	createFreshUser,
	expectActiveOrg,
	finishOnboardingAsOrgMember,
	finishOnboardingWithoutOrg,
	markDocument,
} from "./fresh-user";
import { enCopy, messagePattern, orgSettingsCopy } from "./kit-catalog";
import { expectImageLoaded, fakeLogoStorage, makeImage } from "./logo-storage";
import { createThrowawayOrg } from "./throwaway-org";

/** Cancels the pending invitation for `email` on the members page, confirmed in its dialog. */
async function cancelInvitation(page: Page, email: string): Promise<void> {
	const row = page
		.getByRole("main")
		.getByRole("listitem")
		.filter({ hasText: email });
	await row
		.getByRole("button", { name: orgSettingsCopy("cancelInvite") })
		.click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: orgSettingsCopy("cancelInviteConfirm") })
		.click();
	await expect(row).toHaveCount(0, { timeout: 10_000 });
}

test.describe("organization flows", () => {
	test("organizations page renders for authenticated user", async ({
		page,
	}) => {
		await page.goto("/organizations");
		expect(page.url()).not.toMatch(/\/auth\/sign-in/);
	});

	test("seeded acme org is visible on organizations page", async ({ page }) => {
		await page.goto("/organizations");
		await expect(page.getByText(/acme/i).first()).toBeVisible({
			timeout: 10_000,
		});
	});

	test("acme org settings page renders with members", async ({ page }) => {
		await page.goto("/organizations/acme/settings/members");

		await expect(page.getByRole("heading", { name: /members/i })).toBeVisible({
			timeout: 10_000,
		});

		await expect(
			page.getByText(/admin@fuutu.local|member@fuutu.local/).first(),
		).toBeVisible();
	});

	test("can navigate from sidebar to organizations", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "Sidebar navigation works differently on mobile");
		// Organization group only appears in org context
		await page.goto("/organizations/acme/dashboard");

		// "Settings" is a collapsible — expand it, then click "General" sub-link
		await page
			.getByRole("button", { name: /^settings$/i })
			.first()
			.click();
		await page
			.getByRole("link", { name: /general/i })
			.first()
			.click();
		await expect(page).toHaveURL(/\/organizations\/acme\/settings\/general/);
	});
});

test.describe("organization settings — invite & members", () => {
	test("org settings page has invite form with email input and invite button", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/settings/members");

		await expect(page.getByRole("heading", { name: /members/i })).toBeVisible({
			timeout: 10_000,
		});

		// Invite form: email input + invite submit button
		await expect(page.getByPlaceholder(/teammate@company\.com/i)).toBeVisible({
			timeout: 10_000,
		});
		await expect(page.getByRole("button", { name: /^invite$/i })).toBeVisible();
	});

	// Regression (QA B27): the invite field had only a placeholder.
	test("the invite email field has an accessible label", async ({ page }) => {
		await page.goto("/organizations/acme/settings/members");
		await expect(
			page.getByRole("textbox", {
				name: orgSettingsCopy("inviteEmailLabel"),
				exact: true,
			}),
		).toBeVisible({ timeout: 10_000 });
	});

	test("invite form includes role selector", async ({ page }) => {
		await page.goto("/organizations/acme/settings/members");

		await expect(page.getByRole("heading", { name: /members/i })).toBeVisible({
			timeout: 10_000,
		});

		// Invite role select is labeled exactly "Role" — per-member role
		// selects are labeled "Change role for …".
		await expect(page.getByRole("combobox", { name: /^role$/i })).toBeVisible({
			timeout: 10_000,
		});
	});

	test("members list is visible on org settings page", async ({ page }) => {
		await page.goto("/organizations/acme/settings/members");

		await expect(page.getByRole("heading", { name: /members/i })).toBeVisible({
			timeout: 10_000,
		});

		// Seeded members (admin@fuutu.local, member@fuutu.local) should appear
		await expect(
			page.getByText(/admin@fuutu\.local|member@fuutu\.local/).first(),
		).toBeVisible({ timeout: 10_000 });
	});

	test("inviting a teammate adds them to pending invitations", async ({
		page,
	}) => {
		const inviteEmail = `qa-invite-${Date.now()}@fuutu.local`;

		await page.goto("/organizations/acme/settings/members");

		await expect(page.getByRole("heading", { name: /members/i })).toBeVisible({
			timeout: 10_000,
		});

		// Fill invite form and submit
		const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
		await expect(emailInput).toBeVisible({ timeout: 10_000 });
		await emailInput.fill(inviteEmail);

		const inviteButton = page.getByRole("button", { name: /^invite$/i });
		await inviteButton.click();

		// The invited email appears in the pending invitations section —
		// scoped to <main>: the "invitation sent" toast names it too.
		await expect(page.getByRole("main").getByText(inviteEmail)).toBeVisible({
			timeout: 10_000,
		});

		// "Cancel invite" on THIS invitation's row — other pending invites
		// (from earlier runs) may be listed above it.
		await cancelInvitation(page, inviteEmail);
		await expect(page.getByRole("main").getByText(inviteEmail)).not.toBeVisible(
			{
				timeout: 10_000,
			},
		);
	});

	// Regression (QA B04): one click cancelled an invitation, no question asked.
	test("cancelling an invitation asks first; keeping it leaves it pending", async ({
		page,
	}) => {
		const inviteEmail = `qa-cancel-${Date.now()}@fuutu.local`;
		await page.goto("/organizations/acme/settings/members");
		const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
		await expect(emailInput).toBeVisible({ timeout: 10_000 });
		await emailInput.fill(inviteEmail);
		await page.getByRole("button", { name: /^invite$/i }).click();
		const row = page
			.getByRole("main")
			.getByRole("listitem")
			.filter({ hasText: inviteEmail });
		await expect(row).toBeVisible({ timeout: 10_000 });

		await row
			.getByRole("button", { name: orgSettingsCopy("cancelInvite") })
			.click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toContainText(inviteEmail);
		await dialog
			.getByRole("button", { name: orgSettingsCopy("keepInvite") })
			.click();
		await expect(dialog).toHaveCount(0);
		await expect(row).toBeVisible();

		await cancelInvitation(page, inviteEmail);
		// Regression (QA N5): the row vanished without a confirmation.
		await expect(
			page.locator("[data-sonner-toast]", {
				hasText: orgSettingsCopy("inviteCancelled", { email: inviteEmail }),
			}),
		).toBeVisible();
	});

	// Regression (QA N5): the member's row vanished without a confirmation.
	test("removing a member after confirming says so in a toast", async ({
		browser,
		baseURL,
		request,
	}) => {
		test.skip(
			config.features.organizationsMode !== "on",
			"Needs optional organizations: the owner skips the org step",
		);
		const origin = new URL(baseURL ?? "").origin;
		const headers = { origin };
		const owner = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		const memberContext = await browser.newContext({
			baseURL,
			storageState: { cookies: [], origins: [] },
		});
		try {
			await finishOnboardingWithoutOrg(owner.page);
			const slug = `e2e-remove-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
			const created = await owner.context.request.post("/api/organizations", {
				data: { name: slug, slug },
				headers,
			});
			expect(created.ok(), await created.text()).toBe(true);
			const orgId = ((await created.json()) as { id: string }).id;
			const invited = await owner.context.request.post(
				`/api/organizations/${orgId}/members/invite`,
				{ data: { email: "member@fuutu.local", role: "member" }, headers },
			);
			expect(invited.ok(), await invited.text()).toBe(true);
			const invitationId = ((await invited.json()) as { id: string }).id;
			const signIn = await memberContext.request.post(
				"/api/auth/sign-in/email",
				{
					data: { email: "member@fuutu.local", password: "DevPassword!2345" },
					headers,
				},
			);
			expect(signIn.ok()).toBe(true);
			const accepted = await memberContext.request.post(
				"/api/auth/organization/accept-invitation",
				{ data: { invitationId }, headers },
			);
			expect(accepted.ok(), await accepted.text()).toBe(true);

			const page = owner.page;
			await page.goto(`/organizations/${slug}/settings/members`);
			const memberRow = page
				.getByRole("main")
				.getByRole("listitem")
				.filter({ hasText: "member@fuutu.local" });
			await memberRow
				.getByRole("button", { name: orgSettingsCopy("removeMember") })
				.click();
			await page
				.getByRole("dialog")
				.getByRole("button", { name: orgSettingsCopy("removeMemberConfirm") })
				.click();
			await expect(memberRow).toHaveCount(0, { timeout: 10_000 });
			await expect(
				page.locator("[data-sonner-toast]", {
					hasText: messagePattern(
						"saas/organizations.json",
						"organizations.settings.memberRemoved",
					),
				}),
			).toBeVisible();
		} finally {
			await memberContext.close();
			await owner.cleanup();
		}
	});

	// Regression (QA B04): one click removed a member, no question asked.
	test("removing a member asks first; cancelling the dialog keeps them", async ({
		page,
	}) => {
		let removeRequests = 0;
		page.on("request", (request) => {
			if (request.url().includes("/members/remove")) removeRequests++;
		});
		await page.goto("/organizations/acme/settings/members");
		const memberRow = page
			.getByRole("main")
			.getByRole("listitem")
			.filter({ hasText: "member@fuutu.local" });
		await memberRow
			.getByRole("button", { name: orgSettingsCopy("removeMember") })
			.click();

		const dialog = page.getByRole("dialog");
		await expect(
			dialog.getByRole("button", {
				name: orgSettingsCopy("removeMemberConfirm"),
			}),
		).toBeVisible();
		await dialog.getByRole("button", { name: /^cancel$/i }).click();
		await expect(dialog).toHaveCount(0);
		await expect(memberRow).toBeVisible();
		expect(removeRequests).toBe(0);
	});

	// Regression: re-inviting a pending email made the API answer 500.
	test("inviting a new email creates the invitation and confirms it", async ({
		page,
	}) => {
		const inviteEmail = `qa-new-${Date.now()}@fuutu.local`;

		await page.goto("/organizations/acme/settings/members");
		const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
		await expect(emailInput).toBeVisible({ timeout: 10_000 });

		const response = page.waitForResponse((r) =>
			r.url().includes("/organizations/members/invite"),
		);
		await emailInput.fill(inviteEmail);
		await page.getByRole("button", { name: /^invite$/i }).click();
		expect((await response).status()).toBe(200);

		await expect(
			page.getByText(orgSettingsCopy("inviteSent", { email: inviteEmail })),
		).toBeVisible({ timeout: 10_000 });
		const row = page
			.getByRole("main")
			.getByRole("listitem")
			.filter({ hasText: inviteEmail });
		await expect(row).toBeVisible({ timeout: 10_000 });
		await expect(emailInput).toHaveValue("");
		await expect(page.getByText(orgSettingsCopy("failed"))).toHaveCount(0);

		await cancelInvitation(page, inviteEmail);
	});

	// Regression: the browser accepts `name@host` without a dotted TLD, the
	// API's email check does not — the page showed "Action failed."
	test("an email the API rejects shows 'enter a valid email', not a generic error", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/settings/members");
		const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
		await expect(emailInput).toBeVisible({ timeout: 10_000 });

		const response = page.waitForResponse((r) =>
			r.url().includes("/organizations/members/invite"),
		);
		await emailInput.fill(`qa-notld-${Date.now()}@test`);
		await page.getByRole("button", { name: /^invite$/i }).click();
		expect((await response).status()).toBe(400);

		await expect(
			page.getByText(orgSettingsCopy("inviteInvalidEmail")),
		).toBeVisible({ timeout: 10_000 });
		await expect(page.getByText(orgSettingsCopy("failed"))).toHaveCount(0);
	});

	test("re-inviting a pending email shows 'already invited', not a generic error", async ({
		page,
	}) => {
		const inviteEmail = `qa-reinvite-${Date.now()}@fuutu.local`;

		await page.goto("/organizations/acme/settings/members");
		const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
		await expect(emailInput).toBeVisible({ timeout: 10_000 });
		const inviteButton = page.getByRole("button", { name: /^invite$/i });

		await emailInput.fill(inviteEmail);
		await inviteButton.click();
		const row = page
			.getByRole("main")
			.getByRole("listitem")
			.filter({ hasText: inviteEmail });
		await expect(row).toBeVisible({ timeout: 10_000 });

		const response = page.waitForResponse((r) =>
			r.url().includes("/organizations/members/invite"),
		);
		await emailInput.fill(inviteEmail);
		await inviteButton.click();
		expect((await response).status()).toBe(409);
		await expect(
			page.getByText(/already has a pending invitation/i),
		).toBeVisible({ timeout: 10_000 });

		await cancelInvitation(page, inviteEmail);
		await expect(page.getByRole("main").getByText(inviteEmail)).not.toBeVisible(
			{
				timeout: 10_000,
			},
		);
	});

	test("an owner can change a member's role and change it back", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/settings/members");
		// Scoped to <main>: the sidebar's user menu is a listitem too.
		const memberRow = page
			.getByRole("main")
			.getByRole("listitem")
			.filter({ hasText: "member@fuutu.local" });
		const roleSelect = memberRow.getByRole("combobox", {
			name: /change role for member user/i,
		});
		await expect(roleSelect).toBeVisible({ timeout: 10_000 });

		await roleSelect.click();
		await page.getByRole("option", { name: /^admin$/i }).click();
		await expect(page.getByText(/role updated/i).first()).toBeVisible({
			timeout: 10_000,
		});
		await expect(memberRow).toContainText(/· admin/i);

		await roleSelect.click();
		await page.getByRole("option", { name: /^member$/i }).click();
		await expect(memberRow).toContainText(/· member/i, { timeout: 10_000 });
	});

	test("the owner's own row has no role select", async ({ page }) => {
		await page.goto("/organizations/acme/settings/members");
		const ownRow = page
			.getByRole("main")
			.getByRole("listitem")
			.filter({ hasText: "admin@fuutu.local" });
		await expect(ownRow).toBeVisible({ timeout: 10_000 });
		await expect(ownRow.getByRole("combobox")).toHaveCount(0);
	});

	test("a seat-limit rejection shows the seat cap and the upgrade link", async ({
		page,
	}) => {
		// Replay the server's typed PAYMENT_REQUIRED error (wire shape pinned
		// by packages/api seat-limit-wire.test.ts) — the UI must not
		// pre-count seats, it reacts to the server's answer.
		await page.route("**/api/rpc/organizations/members/invite", (route) =>
			route.fulfill({
				status: 402,
				contentType: "application/json",
				body: JSON.stringify({
					json: {
						defined: false,
						code: "PAYMENT_REQUIRED",
						status: 402,
						message: "Organization seat limit reached",
						data: {
							seatsTotal: 3,
							upgradeUrl: "/organizations/acme/settings/billing",
						},
					},
				}),
			}),
		);

		await page.goto("/organizations/acme/settings/members");
		const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
		await expect(emailInput).toBeVisible({ timeout: 10_000 });
		await emailInput.fill(`qa-seat-${Date.now()}@fuutu.local`);
		await page.getByRole("button", { name: /^invite$/i }).click();

		// The banner (the toast says the same — below).
		await expect(
			page
				.getByRole("main")
				.getByText(orgSettingsCopy("seatLimitReached", { seats: 3 })),
		).toBeVisible({ timeout: 10_000 });
		await expect(
			page.getByRole("link", { name: orgSettingsCopy("seatLimitCta") }),
		).toHaveAttribute("href", "/organizations/acme/settings/billing");

		// Regression (QA N12): Invite stayed enabled at the limit and a
		// further click was refused without any feedback.
		await expect(
			page.locator("[data-sonner-toast]").filter({
				hasText: orgSettingsCopy("seatLimitReached", { seats: 3 }),
			}),
		).toBeVisible();
		const inviteButton = page.getByRole("button", { name: /^invite$/i });
		await emailInput.fill(`qa-seat-next-${Date.now()}@fuutu.local`);
		await expect(inviteButton).toBeDisabled();
		await expect(inviteButton).toHaveAccessibleDescription(
			orgSettingsCopy("seatLimitHint"),
		);
	});
});

// Regression (QA N13): at 768px a deep org route's breadcrumb wrapped onto
// two lines and rose above the header.
test("at 768px a long org breadcrumb stays on one line inside the header", async ({
	browser,
	baseURL,
	request,
	isMobile,
}) => {
	test.skip(isMobile, "the header breadcrumb is hidden on phones");
	// Its own user: the seeded admin's active org is shared by parallel specs.
	const owner = await createFreshUser({
		browser,
		baseURL: baseURL ?? "",
		admin: request,
	});
	try {
		const slug = `e2e-crumb-long-${Date.now()}`;
		const created = await owner.context.request.post("/api/organizations", {
			data: {
				name: "Crumb Labs International Holding and Ventures GmbH",
				slug,
			},
			headers: { origin: new URL(baseURL ?? "").origin },
		});
		expect(created.ok(), await created.text()).toBe(true);
		const page = owner.page;
		await finishOnboardingAsOrgMember(page);
		await page.setViewportSize({ width: 768, height: 900 });
		await page.goto(`/organizations/${slug}/settings/members`);
		const crumbs = page.getByRole("navigation", { name: /breadcrumb/i });
		await expect(crumbs.getByText(/members/i)).toBeVisible({
			timeout: 10_000,
		});
		const list = crumbs.getByRole("list");
		const header = page.locator("header").filter({ has: crumbs });
		const [listBox, headerBox, itemBox] = await Promise.all([
			list.boundingBox(),
			header.boundingBox(),
			crumbs.getByRole("listitem").first().boundingBox(),
		]);
		if (!listBox || !headerBox || !itemBox) throw new Error("no layout");
		expect(listBox.height, "one line").toBeLessThanOrEqual(itemBox.height + 1);
		expect(listBox.y).toBeGreaterThanOrEqual(headerBox.y);
		expect(listBox.y + listBox.height).toBeLessThanOrEqual(
			headerBox.y + headerBox.height,
		);
		expect(listBox.x + listBox.width).toBeLessThanOrEqual(
			headerBox.x + headerBox.width,
		);
	} finally {
		await owner.cleanup();
	}
});

test("the org breadcrumb shows the organization's name, not its slug", async ({
	page,
	browser,
	baseURL,
}) => {
	const slug = `e2e-crumb-${Date.now()}`;
	const org = await createThrowawayOrg({
		browser,
		baseURL: baseURL ?? new URL(page.url()).origin,
		admin: page.request,
		name: "Crumb Labs GmbH",
		slug,
		joinAsOwner: true,
	});
	try {
		await page.goto(`/organizations/${slug}/settings/general`);
		const crumbs = page.getByRole("navigation", { name: /breadcrumb/i });
		await expect(
			crumbs.getByRole("link", { name: "Crumb Labs GmbH" }),
		).toBeVisible({ timeout: 10_000 });
		await expect(crumbs).not.toContainText(/e2e-crumb/i);
	} finally {
		await org.cleanup();
	}
});

test.describe("org membership guard", () => {
	test("unknown org slug answers 404 without the app shell", async ({
		page,
	}) => {
		// Regression: organizations/[slug] had no layout guard, so org pages
		// rendered their shell for non-members / nonexistent orgs.
		const response = await page.goto("/organizations/no-such-org/dashboard");
		expect(response?.status()).toBe(404);
		await expect(page.locator("[data-sidebar='sidebar']")).toHaveCount(0);
		// Its own title, not Next's "404: This page could not be found." (QA B25).
		await expect(page).not.toHaveTitle(/404: This page could not be found/);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	});

	test("a soft navigation to an unknown org slug asks the API about no organization the user is not in", async ({
		page,
	}) => {
		// Owner review K13: the kept shell (header, sidebar, switcher) asked
		// Better Auth for the full organization behind the new URL's slug —
		// a 400 "Organization not found" (403 for another org) on every soft
		// navigation to an org the user is not in. The shell only loads
		// organizations from the user's own list.
		await page.goto("/organizations/acme/dashboard");
		await expect(page.locator("[data-sidebar='sidebar']")).toBeVisible();
		await page.waitForLoadState("networkidle");
		const failed: string[] = [];
		page.on("response", (response) => {
			if (response.status() >= 400 && response.url().includes("/api/")) {
				failed.push(`${response.status()} ${response.url()}`);
			}
		});
		await page.evaluate(() => {
			const { next } = window as unknown as {
				next: { router: { push: (href: string) => void } };
			};
			next.router.push("/organizations/no-such-org/dashboard");
		});
		await page.waitForURL("**/organizations/no-such-org/dashboard");
		// The not-found view, inside the kept shell.
		await expect(
			page.getByRole("heading", { level: 1 }),
		).not.toHaveAccessibleName("Acme");
		// Proves an absence: give the kept shell's queries time to fire.
		await page.waitForLoadState("networkidle");
		await page.waitForTimeout(2_000);
		expect(failed).toEqual([]);
	});

	test("another org's pages answer 404 to a non-member and never name it", async ({
		page,
		browser,
		baseURL,
	}) => {
		const slug = `e2e-private-${Date.now()}`;
		const name = `Private Org ${Date.now()}`;
		// Created by a throwaway user — the seeded member is not in it.
		const org = await createThrowawayOrg({
			browser,
			baseURL: baseURL ?? new URL(page.url()).origin,
			admin: page.request,
			name,
			slug,
		});

		const memberContext = await browser.newContext({
			storageState: { cookies: [], origins: [] },
		});
		try {
			const member = await memberContext.newPage();
			await member.goto("/auth/sign-in");
			await member.getByLabel("Email").fill("member@fuutu.local");
			await member.getByLabel("Password").fill("DevPassword!2345");
			await member
				.getByRole("button", { name: "Sign in", exact: true })
				.click();
			await member.waitForURL(/\/dashboard|\/onboarding/, {
				timeout: 30_000,
			});

			for (const path of ["dashboard", "settings/billing"]) {
				const response = await member.goto(`/organizations/${slug}/${path}`);
				expect(response?.status(), path).toBe(404);
				await expect(member.locator("[data-sidebar='sidebar']")).toHaveCount(0);
				await expect(member.getByText(/something went wrong/i)).toHaveCount(0);
				expect(await member.content()).not.toContain(name);
			}
		} finally {
			await memberContext.close();
			await org.cleanup();
		}
	});
});

test.describe("removed from an organization", () => {
	test("a reload of the org page sends a removed member home with a notice, not a bare 404", async ({
		browser,
		baseURL,
		request,
	}) => {
		test.skip(
			config.features.organizationsMode === "off",
			"Organizations are off",
		);
		const origin = new URL(baseURL ?? "").origin;
		const headers = { origin };
		const owner = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		const memberContext = await browser.newContext({
			baseURL,
			storageState: { cookies: [], origins: [] },
		});
		try {
			const slug = `e2e-removed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
			const created = await owner.context.request.post("/api/organizations", {
				data: { name: slug, slug },
				headers,
			});
			expect(created.ok(), await created.text()).toBe(true);
			const orgId = ((await created.json()) as { id: string }).id;
			const invited = await owner.context.request.post(
				`/api/organizations/${orgId}/members/invite`,
				{ data: { email: "member@fuutu.local", role: "member" }, headers },
			);
			expect(invited.ok(), await invited.text()).toBe(true);
			const invitationId = ((await invited.json()) as { id: string }).id;

			await memberContext.addCookies([
				{ name: "fuutu.consent.v1", value: "granted", url: origin },
			]);
			const signIn = await memberContext.request.post(
				"/api/auth/sign-in/email",
				{
					data: { email: "member@fuutu.local", password: "DevPassword!2345" },
					headers,
				},
			);
			expect(signIn.ok()).toBe(true);
			const accepted = await memberContext.request.post(
				"/api/auth/organization/accept-invitation",
				{ data: { invitationId }, headers },
			);
			expect(accepted.ok(), await accepted.text()).toBe(true);
			const member = await memberContext.newPage();
			await member.goto(`/organizations/${slug}/dashboard`);
			await expect(member).toHaveURL(
				new RegExp(`/organizations/${slug}/dashboard$`),
			);

			const removed = await owner.context.request.delete(
				`/api/organizations/${orgId}/members/${encodeURIComponent("member@fuutu.local")}`,
				{ headers },
			);
			expect(removed.ok(), await removed.text()).toBe(true);

			// Regression (QA B21): the reload answered a bare 404.
			// The open org shell refetches the org (focus, polling): Better Auth
			// answers 403 and clears the session's active org — the guard must
			// still recognise the former member.
			const refetch = await memberContext.request.get(
				`/api/auth/organization/get-full-organization?organizationSlug=${slug}`,
			);
			expect(refetch.status()).toBe(403);
			await member.reload();
			await expect(member).toHaveURL(/\/dashboard\?error=org-access-lost$/, {
				timeout: 15_000,
			});
			await expect(
				member.getByText(/no longer have access to that organization/i),
			).toBeVisible();
		} finally {
			await memberContext.close();
			await owner.cleanup();
		}
	});
});

test.describe("org membership guard (unauthenticated)", () => {
	test.use({ storageState: { cookies: [], origins: [] } });

	test("org dashboard redirects unauthenticated users to sign-in", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/dashboard");
		await expect(page).toHaveURL(/\/auth\/sign-in/);
	});
});

// Anyone can sign up with an invited address. Until that address is
// verified, the invitation is neither listed nor accepted — the pages ask
// to verify the email instead.
/** Seeded, verified, in no organization (packages/db/prisma/seed.ts). */
const VERIFIED_INVITEE = "invitee@fuutu.local";

test.describe("invitations need a verified email", () => {
	test("an unverified sign-up with the invited address cannot see or accept it; a verified one can", async ({
		browser,
		baseURL,
		request,
	}) => {
		test.skip(
			config.features.organizationsMode === "off",
			"organizations are off — no invitations",
		);
		// Better Auth refuses cookie-authenticated POSTs without an Origin.
		const headers = { origin: new URL(baseURL ?? "").origin };
		const email = `qa-unverified-${Date.now()}@fuutu.local`;
		const password = "InviteePassword!2345";
		const org = (await (
			await request.get(
				"/api/auth/organization/get-full-organization?organizationSlug=acme",
			)
		).json()) as { id: string };
		const invited = await request.post(
			`/api/organizations/${org.id}/members/invite`,
			{ data: { email, role: "admin" }, headers },
		);
		expect(invited.ok(), await invited.text()).toBe(true);
		const invitation = (await invited.json()) as { id: string };

		const context = await browser.newContext({
			baseURL,
			storageState: { cookies: [], origins: [] },
		});
		await context.addCookies([
			{ name: "fuutu.consent.v1", value: "granted", url: baseURL },
		]);
		let userId: string | undefined;
		let verifiedInvitationId: string | undefined;
		try {
			const signUp = await context.request.post("/api/auth/sign-up/email", {
				data: { email, password, name: "Unverified Invitee" },
				headers,
			});
			expect(signUp.ok()).toBe(true);
			userId = ((await signUp.json()) as { user: { id: string } }).user.id;

			// Better Auth refuses the accept itself, not only the UI.
			const accept = await context.request.post(
				"/api/auth/organization/accept-invitation",
				{ data: { invitationId: invitation.id }, headers },
			);
			expect(accept.status()).toBe(403);

			const page = await context.newPage();
			await page.goto(`/auth/accept-invitation?id=${invitation.id}`);
			await expect(page.getByText("Verify your email first")).toBeVisible({
				timeout: 10_000,
			});
			await expect(
				page.getByRole("button", { name: "Send verification email" }),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "Accept invitation" }),
			).toHaveCount(0);

			// A new user lands in onboarding; its org step lists invitations.
			await page.goto("/onboarding");
			await expect(page.getByLabel(/full name/i)).toBeVisible({
				timeout: 10_000,
			});
			await page.getByRole("button", { name: /continue/i }).click();
			await expect(page.getByText("Verify your email first")).toBeVisible({
				timeout: 10_000,
			});
			await expect(
				page.getByRole("link", { name: /accept invitation/i }),
			).toHaveCount(0);

			// A verified address sees and accepts its invitation. An admin
			// cannot mark an address verified (that needs mailbox proof), so
			// this half uses the seeded, verified invitee@fuutu.local. The
			// first invitation goes first, so the seat cap stays out of it.
			await request.delete(`/api/organizations/invitations/${invitation.id}`, {
				headers,
			});
			await request.delete(
				`/api/organizations/${org.id}/members/${encodeURIComponent(VERIFIED_INVITEE)}`,
				{ headers },
			);
			const invitedVerified = await request.post(
				`/api/organizations/${org.id}/members/invite`,
				{ data: { email: VERIFIED_INVITEE, role: "admin" }, headers },
			);
			expect(invitedVerified.ok(), await invitedVerified.text()).toBe(true);
			verifiedInvitationId = ((await invitedVerified.json()) as { id: string })
				.id;
			await context.clearCookies();
			await context.addCookies([
				{ name: "fuutu.consent.v1", value: "granted", url: baseURL },
			]);
			const signIn = await context.request.post("/api/auth/sign-in/email", {
				data: { email: VERIFIED_INVITEE, password: "DevPassword!2345" },
				headers,
			});
			expect(signIn.ok()).toBe(true);

			// Its onboarding org step lists the invitation.
			await page.goto("/onboarding");
			await expect(page.getByLabel(/full name/i)).toBeVisible({
				timeout: 10_000,
			});
			await page.getByRole("button", { name: /continue/i }).click();
			await expect(
				page.getByRole("link", { name: /acme.*accept invitation/i }),
			).toBeVisible({ timeout: 10_000 });
			await expect(page.getByText("Verify your email first")).toHaveCount(0);

			await page.goto(`/auth/accept-invitation?id=${verifiedInvitationId}`);
			await page.getByRole("button", { name: "Accept invitation" }).click();
			await expect(page).not.toHaveURL(/\/auth\/accept-invitation/, {
				timeout: 15_000,
			});
			// Not onboarded yet: back on the wizard (no RSC loop, QA B01),
			// past the org step the accepted invitation completed (QA B12).
			await expect(page).toHaveURL(/\/onboarding$/, { timeout: 15_000 });
			if (config.features.organizationsMode === "on") {
				await expect(
					page.getByRole("button", { name: /go to dashboard/i }),
				).toBeVisible({ timeout: 10_000 });
				await expect(page.getByLabel(/full name/i)).toBeHidden();
			}
			const orgs = (await (
				await context.request.get("/api/auth/organization/list")
			).json()) as { slug: string }[];
			expect(orgs.map((o) => o.slug)).toContain("acme");
		} finally {
			await context.close();
			await request.delete(`/api/organizations/invitations/${invitation.id}`, {
				headers,
			});
			if (verifiedInvitationId) {
				await request.delete(
					`/api/organizations/invitations/${verifiedInvitationId}`,
					{ headers },
				);
			}
			await request.delete(
				`/api/organizations/${org.id}/members/${encodeURIComponent(VERIFIED_INVITEE)}`,
				{ headers },
			);
			if (userId) {
				await request.delete(
					`/api/organizations/${org.id}/members/${encodeURIComponent(email)}`,
					{ headers },
				);
				await request.delete(`/api/admin/users/${userId}`, {
					data: { reason: "E2E cleanup", confirmEmail: email },
					headers,
				});
			}
		}
	});
});

test.describe("organization audit log", () => {
	// Regression (QA B17b): From after To silently showed 0 rows.
	test("a From date after the To date says so", async ({ page }) => {
		await page.goto("/organizations/acme/settings/audit-log");
		// Rows come from the client query: the filters are live (hydrated).
		await expect(page.getByRole("row").nth(1)).toBeVisible({
			timeout: 10_000,
		});
		const from = page.getByLabel(enCopy("saas/audit.json", "audit.view.from"), {
			exact: true,
		});
		const to = page.getByLabel(enCopy("saas/audit.json", "audit.view.to"), {
			exact: true,
		});
		await from.fill("2026-12-05");
		await to.fill("2026-12-01");
		await expect(
			page.getByText(enCopy("saas/audit.json", "audit.view.dateRangeInvalid")),
		).toBeVisible();
		await expect(to).toHaveAttribute("aria-invalid", "true");

		await to.fill("2026-12-06");
		await expect(
			page.getByText(enCopy("saas/audit.json", "audit.view.dateRangeInvalid")),
		).toHaveCount(0);
	});

	test("a paid org reads its log inside the plan's retention window", async ({
		page,
	}) => {
		// Seeded Acme is on Pro (auditLogDays 30).
		await page.goto("/organizations/acme/settings/audit-log");
		await expect(page.getByTestId("audit-log-retention-note")).toContainText(
			/30 days/,
			{ timeout: 10_000 },
		);
		await expect(page.getByRole("row").nth(1)).toBeVisible();
		await expect(page.getByTestId("audit-log-upgrade")).toHaveCount(0);
	});

	test("filters the log by category and exports what it shows", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/settings/audit-log");
		const table = page.getByTestId("audit-log-table");
		await expect(table.getByRole("row").nth(1)).toBeVisible({
			timeout: 10_000,
		});
		await page.getByRole("combobox", { name: "Category" }).click();
		await page.getByRole("option", { name: "Invitations" }).click();
		// Seeded invitations, written before the catalog (legacy ids) included.
		await expect(
			table.getByRole("cell", { name: /invit/ }).first(),
		).toBeVisible({ timeout: 10_000 });
		await expect(table.getByRole("cell", { name: /signed in/ })).toHaveCount(0);

		const [download] = await Promise.all([
			page.waitForEvent("download"),
			page.getByTestId("audit-log-export").click(),
		]);
		const csv = await (await download.createReadStream()).toArray();
		const text = Buffer.concat(csv).toString("utf8");
		expect(text.split("\r\n")[0]).toContain("eventId");
		expect(text).toMatch(/org\.invit/);
		expect(text).not.toMatch(/auth\.session/);
		await expect(page.getByText(/entr(y|ies) exported/)).toBeVisible();
	});

	test("says whom an invitation went to, with which role", async ({ page }) => {
		const email = `audit-invitee-${Date.now()}@example.com`;
		await page.goto("/organizations/acme/settings/members");
		await page.getByPlaceholder("teammate@company.com").fill(email);
		await page.getByRole("combobox", { name: "Role", exact: true }).click();
		await page.getByRole("option", { name: "Admin" }).click();
		await page.getByRole("button", { name: "Invite", exact: true }).click();
		const pending = page
			.locator("main")
			.getByRole("listitem")
			.filter({ hasText: email });
		await expect(pending).toBeVisible({ timeout: 10_000 });
		try {
			const row = page
				.getByTestId("audit-log-table")
				.getByRole("row")
				.filter({ hasText: email });
			// Audit rows are written in batches — reload until it is there.
			await expect(async () => {
				await page.goto("/organizations/acme/settings/audit-log");
				// Any actor name: onboarding.spec renames the shared admin.
				await expect(row.getByTestId("audit-entry-summary")).toHaveText(
					new RegExp(`^.+ invited ${email.replace(/\./g, "\\.")} as Admin$`),
					{ timeout: 2_000 },
				);
			}).toPass({ timeout: 20_000 });
			await row.getByTestId("audit-entry-toggle").click();
			await expect(row.getByTestId("audit-entry-details")).toContainText(
				"Invitation",
			);
		} finally {
			await page.goto("/organizations/acme/settings/members");
			await cancelInvitation(page, email);
		}
	});

	test("says whose role changed, from what to what", async ({ page }) => {
		const roleOf = page.getByRole("combobox", {
			name: "Change role for Member User",
		});
		await page.goto("/organizations/acme/settings/members");
		await roleOf.click();
		await page.getByRole("option", { name: "Admin" }).click();
		await expect(roleOf).toContainText("Admin", { timeout: 10_000 });
		try {
			const row = page
				.getByTestId("audit-log-table")
				.getByRole("row")
				.filter({
					// Any actor name: onboarding.spec renames the shared admin.
					hasText: "changed the role of Member User from Member to Admin",
				})
				.first();
			await expect(async () => {
				await page.goto("/organizations/acme/settings/audit-log");
				await expect(row).toBeVisible({ timeout: 2_000 });
			}).toPass({ timeout: 20_000 });
			await row.getByTestId("audit-entry-toggle").click();
			await expect(row.getByTestId("audit-entry-details")).toContainText(
				"member → admin",
			);
		} finally {
			await page.goto("/organizations/acme/settings/members");
			await roleOf.click();
			await page.getByRole("option", { name: "Member", exact: true }).click();
			await expect(roleOf).toContainText("Member");
		}
	});

	// Regression (QA B27): details showed a user target's raw account id.
	test("details name a target user, or a former member — never by id", async ({
		page,
	}) => {
		const rawId = "qa-b27-raw-account-id";
		// The first two rows become a member target and a removed one.
		await page.route(
			"**/api/rpc/organizations/auditLogs/list",
			async (route) => {
				const response = await route.fetch();
				const body = (await response.json()) as {
					json: { items: Record<string, unknown>[] };
				};
				const [member, former] = body.json.items;
				if (member && former) {
					Object.assign(member, {
						target: { type: "user", id: rawId, label: "Bob Member" },
						targetEmail: "bob@example.com",
					});
					Object.assign(former, {
						target: { type: "user", id: rawId, label: null, former: true },
						targetEmail: null,
					});
				}
				await route.fulfill({ response, json: body });
			},
		);
		await page.goto("/organizations/acme/settings/audit-log");
		const rows = page.getByTestId("audit-log-table").getByRole("row");
		const details = page.getByTestId("audit-entry-details");

		await rows.nth(1).getByTestId("audit-entry-toggle").click();
		await expect(details).toContainText("Bob Member (bob@example.com)");
		await rows.nth(2).getByTestId("audit-entry-toggle").click();
		await expect(details.nth(1)).toContainText(
			enCopy("saas/audit.json", "audit.view.formerMember"),
		);
		await expect(page.getByTestId("audit-log-table")).not.toContainText(rawId);
	});

	test("a free org gets the upgrade notice instead of the log", async ({
		page,
		browser,
		baseURL,
	}) => {
		const slug = `e2e-audit-${Date.now()}`;
		const org = await createThrowawayOrg({
			browser,
			baseURL: baseURL ?? new URL(page.url()).origin,
			admin: page.request,
			name: "Audit Free GmbH",
			slug,
			joinAsOwner: true,
		});
		try {
			await page.goto(`/organizations/${slug}/settings/audit-log`);
			const notice = page.getByTestId("audit-log-upgrade");
			await expect(notice).toBeVisible({ timeout: 10_000 });
			await expect(notice.getByRole("link")).toHaveAttribute(
				"href",
				`/organizations/${slug}/settings/billing`,
			);
			await expect(page.getByRole("table")).toHaveCount(0);
		} finally {
			await org.cleanup();
		}
	});
});

test.describe("creating an organization", () => {
	test("from /organizations lands in the new org and the switcher shows it without a reload", async ({
		browser,
		baseURL,
		request,
		isMobile,
	}) => {
		test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
		test.skip(
			config.features.organizationsMode === "off",
			"Organizations are off",
		);
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const { page } = user;
			await finishOnboardingWithoutOrg(page);
			const slug = `fresh-org-${Date.now()}`;

			await page.goto("/organizations");
			await page
				.getByRole("button", { name: /create organization/i })
				.first()
				.click();
			await page.getByLabel(/organization name/i).fill(slug);
			await markDocument(page);
			await page.getByRole("button", { name: /create and open/i }).click();

			await expect(page).toHaveURL(
				new RegExp(`/organizations/${slug}/dashboard$`),
				{ timeout: 15_000 },
			);
			// Regression: the switcher kept the zero-org link until a reload.
			await expectActiveOrg(page, { name: slug, slug });
		} finally {
			await user.cleanup();
		}
	});

	test("the switcher's + opens the create dialog in place", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
		await page.goto("/organizations/acme/dashboard");
		await page.locator('[data-sidebar="header"]').getByRole("button").click();
		await page.getByRole("menuitem", { name: /create organization/i }).click();
		const dialog = page.getByTestId("create-organization-dialog");
		await expect(dialog).toBeVisible();
		// Regression: "+" was a link to /organizations with the form closed.
		await expect(page).toHaveURL(/\/organizations\/acme\/dashboard$/);
		await expect(dialog.getByLabel(/organization name/i)).toBeFocused();
		await dialog.getByRole("button", { name: /cancel/i }).click();
		await expect(dialog).toBeHidden();
	});

	test("from the switcher's + lands in the new org, active and listed, without a reload", async ({
		page,
		request,
		baseURL,
		isMobile,
	}) => {
		test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
		const headers = { origin: new URL(baseURL ?? "").origin };
		const slug = `switcher-org-${Date.now()}`;
		const session = await request.get(
			"/api/auth/get-session?disableCookieCache=true",
		);
		const before = (
			(await session.json()) as {
				session?: { activeOrganizationId?: string | null };
			}
		).session?.activeOrganizationId;
		let createdId: string | null = null;
		page.on("response", async (res) => {
			if (res.url().includes("/api/rpc/organizations/create") && res.ok()) {
				const body = (await res.json()) as { json?: { id?: string } };
				createdId = body.json?.id ?? null;
			}
		});
		try {
			await page.goto("/organizations/acme/dashboard");
			await page.locator('[data-sidebar="header"]').getByRole("button").click();
			await page
				.getByRole("menuitem", { name: /create organization/i })
				.click();
			const dialog = page.getByTestId("create-organization-dialog");
			await dialog.getByLabel(/organization name/i).fill(slug);
			await markDocument(page);
			await dialog.getByRole("button", { name: /create and open/i }).click();

			await expect(page).toHaveURL(
				new RegExp(`/organizations/${slug}/dashboard$`),
				{ timeout: 15_000 },
			);
			// Owner review 1.06: the switcher kept the old org until a reload.
			await expectActiveOrg(page, { name: slug, slug });
		} finally {
			if (createdId) {
				await request.delete(`/api/organizations/${createdId}`, { headers });
			}
			// The admin session is shared by later tests: give Acme back.
			await request.post(
				"/api/auth/organization/set-active?disableCookieCache=true",
				{ data: { organizationId: before ?? null }, headers },
			);
		}
	});

	// QA B4-1: a taken slug — found by the slug check, or by the API when a
	// create race took it meanwhile (409 `slug_taken`) — is said on the
	// slug field, not in a form-wide alert. Nothing is created.
	test("a taken slug is shown on the slug field", async ({ page }) => {
		const slugTaken = enCopy(
			"saas/organizations.json",
			"organizations.list.slugTaken",
		);
		const raced = `raced-${Date.now()}`;
		await page.route("**/api/rpc/organizations/create", (route) =>
			route.fulfill({
				status: 409,
				contentType: "application/json",
				body: JSON.stringify({
					json: {
						defined: false,
						code: "CONFLICT",
						status: 409,
						message: "Organization slug is taken",
						data: { reason: "slug_taken" },
					},
				}),
			}),
		);
		await page.goto("/organizations");
		await page
			.getByRole("button", { name: /create organization/i })
			.first()
			.click();
		const dialog = page.getByTestId("create-organization-dialog");
		const slugField = dialog.getByLabel(/^url$/i);

		for (const slug of ["acme", raced]) {
			await dialog.getByLabel(/organization name/i).fill(`Taken ${slug}`);
			await slugField.fill(slug);
			await dialog.getByRole("button", { name: /create and open/i }).click();

			const error = dialog.getByTestId("org-slug-error");
			await expect(error).toHaveText(slugTaken);
			await expect(slugField).toHaveAttribute("aria-invalid", "true");
			await expect(slugField).toHaveAccessibleDescription(
				new RegExp(slugTaken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
			);
			// No form-wide alert besides the field's own error.
			await expect(
				dialog.locator('[role="alert"]:not([data-slot="field-error"])'),
			).toHaveCount(0);
			// Editing the slug clears it.
			await slugField.fill(`${slug}-2`);
			await expect(error).toHaveCount(0);
		}
		await expect(page).toHaveURL(/\/organizations$/);
	});

	test("the dialog takes a custom URL slug", async ({
		browser,
		baseURL,
		request,
		isMobile,
	}) => {
		test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const { page } = user;
			await finishOnboardingWithoutOrg(page);
			const stamp = Date.now();
			await page.goto("/organizations");
			await page
				.getByRole("button", { name: /create organization/i })
				.first()
				.click();
			const dialog = page.getByTestId("create-organization-dialog");
			await dialog.getByLabel(/organization name/i).fill(`Slug Org ${stamp}`);
			await expect(dialog.getByLabel(/^url$/i)).toHaveValue(
				`slug-org-${stamp}`,
			);
			await dialog.getByLabel(/^url$/i).fill(`custom-${stamp}`);
			await dialog.getByRole("button", { name: /create and open/i }).click();
			await expect(page).toHaveURL(
				new RegExp(`/organizations/custom-${stamp}/dashboard$`),
				{ timeout: 15_000 },
			);
		} finally {
			await user.cleanup();
		}
	});

	// Regression (owner review 2026-12-05): a picked logo showed no preview
	// and was lost after create. The logo must show in the dialog preview,
	// the switcher and settings.
	for (const [label, type] of [
		["PNG", "image/png"],
		["JPEG", "image/jpeg"],
	] as const) {
		test(`a ${label} logo shows in the preview, the switcher, the org home and settings`, async ({
			browser,
			baseURL,
			request,
			isMobile,
		}) => {
			test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
			const user = await createFreshUser({
				browser,
				baseURL: baseURL ?? "",
				admin: request,
			});
			try {
				const { page } = user;
				await finishOnboardingWithoutOrg(page);
				const storage = await fakeLogoStorage(page, baseURL ?? "");
				const slug = `logo-${label.toLowerCase()}-${Date.now()}`;

				await page.goto("/organizations");
				const image = await makeImage(page, type);
				await page
					.getByRole("button", { name: /create organization/i })
					.first()
					.click();
				const dialog = page.getByTestId("create-organization-dialog");
				await dialog.getByLabel(/organization name/i).fill(slug);
				await dialog.locator('input[type="file"]').setInputFiles({
					name: `logo.${label.toLowerCase()}`,
					mimeType: type,
					buffer: image,
				});
				await expectImageLoaded(dialog.getByTestId("org-logo-preview"));
				await expect(dialog.getByTestId("org-logo-error")).toHaveCount(0);
				await dialog.getByRole("button", { name: /create and open/i }).click();

				await expect(page).toHaveURL(
					new RegExp(`/organizations/${slug}/dashboard$`),
					{ timeout: 15_000 },
				);
				expect(storage.presigns.map((p) => p.contentType)).toEqual([type]);
				await expectImageLoaded(
					page
						.getByTestId("org-home")
						.locator('img[src*="/image-proxy/organization-logos/"]'),
				);
				await expectImageLoaded(
					page
						.locator('[data-sidebar="header"]')
						.locator('img[src*="/image-proxy/organization-logos/"]'),
				);

				await page.goto(`/organizations/${slug}/settings/general`);
				await expectImageLoaded(page.getByTestId("org-settings-logo"));
			} finally {
				await user.cleanup();
			}
		});
	}

	test("a logo file the browser cannot read is refused with a message", async ({
		page,
	}) => {
		await page.goto("/organizations");
		await page
			.getByRole("button", { name: /create organization/i })
			.first()
			.click();
		const dialog = page.getByTestId("create-organization-dialog");
		// An online-only OneDrive/iCloud file: picked fine, its bytes never come.
		await dialog.locator('input[type="file"]').evaluate((input) => {
			const file = new File(
				[new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
				"og.png",
				{
					type: "image/png",
				},
			);
			file.arrayBuffer = () =>
				Promise.reject(new DOMException("unreadable", "NotReadableError"));
			const transfer = new DataTransfer();
			transfer.items.add(file);
			(input as HTMLInputElement).files = transfer.files;
			input.dispatchEvent(new Event("change", { bubbles: true }));
		});
		await expect(dialog.getByTestId("org-logo-error")).toContainText(
			/could not be read/i,
		);
		await expect(dialog.getByTestId("org-logo-preview")).toHaveCount(0);
		await expect(dialog.getByRole("button", { name: /^remove$/i })).toHaveCount(
			0,
		);

		await dialog.locator('input[type="file"]').setInputFiles({
			name: "logo.svg",
			mimeType: "image/svg+xml",
			buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
		});
		await expect(dialog.getByTestId("org-logo-error")).toContainText(
			/not supported/i,
		);
	});

	test("a taken slug is refused in the dialog without creating anything", async ({
		page,
	}) => {
		let createCalls = 0;
		page.on("request", (req) => {
			if (req.url().includes("/api/rpc/organizations/create")) createCalls++;
		});
		await page.goto("/organizations");
		await page
			.getByRole("button", { name: /create organization/i })
			.first()
			.click();
		const dialog = page.getByTestId("create-organization-dialog");
		await dialog.getByLabel(/organization name/i).fill("Acme");
		await expect(dialog.getByLabel(/^url$/i)).toHaveValue("acme");
		await dialog.getByRole("button", { name: /create and open/i }).click();
		await expect(dialog.getByRole("alert")).toContainText(/already taken/i);
		expect(createCalls).toBe(0);
	});

	test("at the organization cap the dialog says so before any submit", async ({
		page,
	}) => {
		await page.route("**/api/rpc/organizations/quota", (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					json: { owned: 5, limit: 5, canCreate: false },
				}),
			}),
		);
		let createCalls = 0;
		page.on("request", (req) => {
			if (req.url().includes("/api/rpc/organizations/create")) createCalls++;
		});
		// The page rendered below the cap (another tab created the last
		// allowed org since): the dialog re-reads the quota and shows the
		// cap instead of a form.
		await page.goto("/organizations");
		await page
			.getByRole("button", { name: /create organization/i })
			.first()
			.click();
		const dialog = page.getByTestId("create-organization-dialog");
		await expect(dialog.getByTestId("org-create-limit")).toBeVisible();
		await expect(
			dialog.getByRole("button", { name: /create and open/i }),
		).toBeHidden();
		await expect(dialog.getByLabel(/organization name/i)).toBeHidden();
		expect(createCalls).toBe(0);
	});

	test("below the cap the dialog shows how many organizations the user will own", async ({
		page,
	}) => {
		await page.route("**/api/rpc/organizations/quota", (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					json: { owned: 1, limit: 5, canCreate: true },
				}),
			}),
		);
		await page.goto("/organizations/acme/dashboard");
		await page.locator('[data-sidebar="header"]').getByRole("button").click();
		await page.getByRole("menuitem", { name: /create organization/i }).click();
		await expect(page.getByTestId("org-create-quota")).toContainText(/2 of 5/);
	});
});

test.describe("switcher context", () => {
	test("an org route shows the org, your role and its plan; personal shows Personal", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
		await page.goto("/organizations/acme/dashboard");
		const trigger = page.getByTestId("org-switcher-trigger");
		await expect(trigger).toHaveAttribute("data-context", "organization");
		await expect(trigger).toContainText(/acme/i);
		await expect(trigger).toContainText(/you · (owner|admin|member)/i);
		await expect(page.getByTestId("org-switcher-plan")).toBeVisible();

		await page.goto("/dashboard");
		await expect(trigger).toHaveAttribute("data-context", "personal");
		await expect(trigger).toContainText(/personal account/i);
	});

	// QA N7: on an account settings page the menu offered no "Personal"
	// entry. Reported in forced mode, which has no personal workspace (QA
	// N4); with organizations "on" the switch must work from there too.
	test("account settings offer the switch to Personal", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
		test.skip(
			config.features.organizationsMode !== "on",
			'Personal exists only with organizationsMode "on"',
		);
		await page.goto("/organizations/acme/dashboard");
		await page.goto("/settings?tab=sessions");
		await page.getByTestId("org-switcher-trigger").click();
		await page.getByRole("menuitem", { name: /personal account/i }).click();
		await expect(page).toHaveURL(/\/dashboard$/);
		await expect(page.getByTestId("org-switcher-trigger")).toHaveAttribute(
			"data-context",
			"personal",
		);
	});

	test("the mobile top bar names the context without opening the sheet", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/organizations/acme/dashboard");
		const context = page.getByTestId("mobile-context");
		await expect(context).toHaveAttribute("data-context", "organization");
		await expect(context).toContainText(/acme/i);
		await page.goto("/dashboard");
		if (config.features.organizationsMode === "forced") {
			// Forced mode has no personal scope: /dashboard goes on into an
			// org (QA N4) and the top bar keeps naming it.
			await expect(page).toHaveURL(/\/organizations\/[^/]+\/dashboard$/);
			await expect(context).toHaveAttribute("data-context", "organization");
			await expect(context).not.toContainText(/personal account/i);
			return;
		}
		await expect(context).toHaveAttribute("data-context", "personal");
	});

	test("without organizations the switcher offers to create the first one", async ({
		browser,
		baseURL,
		request,
		isMobile,
	}) => {
		test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
		test.skip(
			authConfig.organizations.allowUserToCreateOrganization !== "all",
			"Only users who may create get the create call to action",
		);
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const { page } = user;
			await finishOnboardingWithoutOrg(page);
			// Regression: a bare "Organizations" link with no explanation.
			const cta = page.getByTestId("org-switcher-create-first");
			await expect(cta).toContainText(/create your first organization/i);
			await cta.click();
			await expect(
				page.getByTestId("create-organization-dialog"),
			).toBeVisible();
			await expect(page).toHaveURL(/\/dashboard$/);
		} finally {
			await user.cleanup();
		}
	});
});
