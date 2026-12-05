import { config } from "@fuutu/config";
import { expect, test } from "./fixtures";
import {
	createFreshUser,
	expectActiveOrg,
	expectNoReload,
	markDocument,
} from "./fresh-user";

const ORGS_MODE = config.features.organizationsMode;
/** Progress badge of step `n` ("Step 2 of 3"). */
const stepBadge = (n: number) => new RegExp(`^step ${n} of \\d+$`, "i");

/**
 * `/onboarding` is for users who have not finished it: a fresh sign-up,
 * no organization. Onboarded users are sent to the dashboard, and an org
 * membership completes the org step — the seeded admin has both.
 */
const freshTest = test.extend<{
	fresh: Awaited<ReturnType<typeof createFreshUser>>;
}>({
	fresh: async ({ browser, baseURL, request }, use) => {
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			await use(user);
		} finally {
			await user.cleanup();
		}
	},
});

test.describe("onboarding flow", () => {
	freshTest(
		"onboarding page is accessible for authenticated user",
		async ({ fresh }) => {
			const { page } = fresh;
			await page.goto("/onboarding");
			await expect(page).not.toHaveURL(/\/auth\/sign-in/);
		},
	);

	freshTest(
		"onboarding page renders with welcome heading",
		async ({ fresh }) => {
			const { page } = fresh;
			await page.goto("/onboarding");
			await expect(page).not.toHaveURL(/\/auth\/sign-in/);

			await expect(
				page.getByRole("heading", { name: /welcome to fuutu/i }),
			).toBeVisible({ timeout: 10_000 });
		},
	);

	freshTest(
		"onboarding has profile setup form with name input and continue button",
		async ({ fresh }) => {
			const { page } = fresh;
			await page.goto("/onboarding");
			await expect(page).not.toHaveURL(/\/auth\/sign-in/);

			// Profile step: full name input labeled "Full name"
			await expect(page.getByLabel(/full name/i)).toBeVisible({
				timeout: 10_000,
			});

			// Continue button to proceed to org step
			await expect(
				page.getByRole("button", { name: /continue/i }),
			).toBeVisible();
		},
	);

	freshTest(
		"onboarding profile step transitions to org step on continue",
		async ({ fresh }) => {
			const { page } = fresh;
			await page.goto("/onboarding");
			await expect(page).not.toHaveURL(/\/auth\/sign-in/);

			// Fill in the name field
			const nameInput = page.getByLabel(/full name/i);
			await expect(nameInput).toBeVisible({ timeout: 10_000 });
			await nameInput.fill("Test Onboarding User");

			// Click continue — calls authClient.updateUser, then advances to org step
			await page.getByRole("button", { name: /continue/i }).click();

			// Org step renders "Skip for now" and "Create organization" buttons
			await expect(
				page.getByRole("button", { name: /skip for now/i }),
			).toBeVisible({ timeout: 10_000 });
			await expect(
				page.getByRole("button", { name: /create organization/i }),
			).toBeVisible({ timeout: 10_000 });
		},
	);

	freshTest(
		"onboarding org step can be skipped to reach done step",
		async ({ fresh }) => {
			const { page } = fresh;
			await page.goto("/onboarding");
			await expect(page).not.toHaveURL(/\/auth\/sign-in/);

			// Profile step — fill name and continue
			const nameInput = page.getByLabel(/full name/i);
			await expect(nameInput).toBeVisible({ timeout: 10_000 });
			await nameInput.fill("Test Onboarding User");
			await page.getByRole("button", { name: /continue/i }).click();

			// Org step — skip
			await expect(
				page.getByRole("button", { name: /skip for now/i }),
			).toBeVisible({ timeout: 10_000 });
			await page.getByRole("button", { name: /skip for now/i }).click();

			// Done step — "Go to dashboard" button appears
			await expect(
				page.getByRole("button", { name: /go to dashboard/i }),
			).toBeVisible({ timeout: 10_000 });
		},
	);

	freshTest(
		"a reload resumes at the step reached instead of restarting",
		async ({ fresh }) => {
			const { page } = fresh;
			await page.goto("/onboarding");
			const nameInput = page.getByLabel(/full name/i);
			await expect(nameInput).toBeVisible({ timeout: 10_000 });
			await nameInput.fill("Test Onboarding User");
			await page.getByRole("button", { name: /continue/i }).click();
			// Step 2 is the org step or, without one, the next app/kit step.
			const secondStep = page.getByText(stepBadge(2));
			await expect(secondStep).toBeVisible({ timeout: 10_000 });

			await page.reload();
			await expect(secondStep).toBeVisible({ timeout: 10_000 });
			await expect(page.getByLabel(/full name/i)).toBeHidden();
		},
	);

	freshTest(
		"forced mode: a member of an organization starts at the profile step and gets no org step",
		async ({ fresh, baseURL }) => {
			const { page } = fresh;
			test.skip(ORGS_MODE !== "forced", 'organizationsMode is not "forced"');
			const created = await fresh.context.request.post("/api/organizations", {
				data: { name: "Forced Org", slug: `forced-org-${Date.now()}` },
				headers: { origin: new URL(baseURL ?? "").origin },
			});
			expect(created.ok(), await created.text()).toBe(true);
			await page.goto("/onboarding");
			const nameInput = page.getByLabel(/full name/i);
			await expect(nameInput).toBeVisible({ timeout: 10_000 });
			await expect(page.getByText(stepBadge(1))).toBeVisible();
			await nameInput.fill("Test Onboarding User");
			await page.getByRole("button", { name: /continue/i }).click();

			await expect(page.getByText(stepBadge(2))).toBeVisible({
				timeout: 10_000,
			});
			await expect(page.getByLabel(/organization name/i)).toBeHidden();
			await expect(
				page.getByRole("button", { name: /create organization/i }),
			).toBeHidden();
		},
	);

	freshTest(
		"an organization created in the flow is not offered again after a reload",
		async ({ fresh }) => {
			const { page } = fresh;
			test.skip(
				ORGS_MODE !== "on",
				'Only organizationsMode "on" offers the org step to an org member',
			);
			// The create call answers like the API (seeded plans may cap orgs).
			await page.route("**/api/rpc/organizations/create", (route) =>
				route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						json: { id: "org-e2e", name: "Onboarding Org", slug: "onb-org" },
					}),
				}),
			);
			await page.goto("/onboarding");
			const nameInput = page.getByLabel(/full name/i);
			await expect(nameInput).toBeVisible({ timeout: 10_000 });
			await nameInput.fill("Test Onboarding User");
			await page.getByRole("button", { name: /continue/i }).click();
			await page.getByLabel(/organization name/i).fill("Onboarding Org");
			await page.getByRole("button", { name: /create organization/i }).click();
			const goToDashboard = page.getByRole("button", {
				name: /go to dashboard/i,
			});
			await expect(goToDashboard).toBeVisible({ timeout: 10_000 });

			await page.reload();
			await expect(goToDashboard).toBeVisible({ timeout: 10_000 });
			await expect(
				page.getByRole("button", { name: /create organization/i }),
			).toBeHidden();
		},
	);

	freshTest(
		"an impersonation started after the page loaded gets the support message",
		async ({ fresh }) => {
			const { page } = fresh;
			// Another tab started impersonating: the guard refuses the update.
			await page.route("**/api/auth/update-user", (route) =>
				route.fulfill({
					status: 403,
					contentType: "application/json",
					body: JSON.stringify({
						code: "IMPERSONATION_FORBIDDEN",
						message: "Not allowed while impersonating a user",
					}),
				}),
			);
			await page.goto("/onboarding");
			const nameInput = page.getByLabel(/full name/i);
			await expect(nameInput).toBeVisible({ timeout: 10_000 });
			await nameInput.fill("Test Onboarding User");
			await page.getByRole("button", { name: /continue/i }).click();

			await expect(
				page.getByText(/can't change this user's name while impersonating/i),
			).toBeVisible({ timeout: 10_000 });
			await expect(
				page.getByText(/could not save onboarding step/i),
			).toBeHidden();
		},
	);
});

test.describe("onboarding — once it is finished", () => {
	test("an onboarded user who opens /onboarding lands on the dashboard", async ({
		page,
	}) => {
		// The seeded admin finished onboarding (QA B13: the wizard restarted).
		await page.goto("/onboarding");
		await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
		await expect(page.getByLabel(/full name/i)).toHaveCount(0);
	});
});

test.describe("onboarding — signing in before it is finished", () => {
	test("a not-onboarded user who signs in sees the wizard, without an RSC loop", async ({
		browser,
		baseURL,
		request,
	}) => {
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const { page, context } = user;
			// A fresh browser: the sign-up session is gone, sign in by hand.
			await context.clearCookies();
			await context.addCookies([
				{ name: "fuutu.consent.v1", value: "granted", url: baseURL ?? "" },
			]);
			const onboardingRsc: string[] = [];
			page.on("request", (req) => {
				const url = new URL(req.url());
				if (url.pathname === "/onboarding" && url.searchParams.has("_rsc")) {
					onboardingRsc.push(req.url());
				}
			});
			await page.goto("/auth/sign-in");
			await page.getByLabel("Email").fill(user.email);
			await page.getByLabel("Password").fill("FreshPassword!2345");
			await page.getByRole("button", { name: "Sign in", exact: true }).click();

			// Regression (QA B01): an empty page while the client re-requested
			// `/onboarding?_rsc=…` about 15 times a second.
			await expect(page).toHaveURL(/\/onboarding$/, { timeout: 15_000 });
			await expect(page.getByLabel(/full name/i)).toBeVisible({
				timeout: 10_000,
			});
			const settled = onboardingRsc.length;
			await page.waitForTimeout(2_000);
			expect(
				onboardingRsc.length - settled,
				"/onboarding kept re-requesting its RSC payload",
			).toBe(0);
			expect(onboardingRsc.length).toBeLessThan(5);
		} finally {
			await user.cleanup();
		}
	});
});

test.describe("onboarding — resuming in a new tab", () => {
	test("after creating an org, a new tab resumes after the org step", async ({
		browser,
		baseURL,
		request,
	}) => {
		test.skip(
			ORGS_MODE !== "on",
			'Only organizationsMode "on" has the org step for members',
		);
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const { page, context } = user;
			const slug = `onboarding-resume-${Date.now()}`;
			await page.goto("/onboarding");
			await page.getByRole("button", { name: /continue/i }).click();
			await page.getByLabel(/organization name/i).fill(slug);
			await page.getByRole("button", { name: /create organization/i }).click();
			await expect(
				page.getByRole("button", { name: /go to dashboard/i }),
			).toBeVisible({ timeout: 10_000 });
			// The tab is closed; its sessionStorage progress is gone (QA B12).
			await page.close();

			const tab = await context.newPage();
			await tab.goto("/onboarding");
			await expect(
				tab.getByRole("button", { name: /go to dashboard/i }),
			).toBeVisible({ timeout: 10_000 });
			await expect(tab.getByLabel(/full name/i)).toBeHidden();
			await expect(
				tab.getByRole("button", { name: /create organization/i }),
			).toBeHidden();
		} finally {
			await user.cleanup();
		}
	});
});

test.describe("onboarding — creating the first organization", () => {
	test("finishing lands in the created organization and the switcher shows it", async ({
		browser,
		baseURL,
		request,
		isMobile,
	}) => {
		test.skip(isMobile, "The switcher sits in the sidebar sheet on mobile");
		test.skip(ORGS_MODE === "off", "Organizations are off");
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const { page } = user;
			const slug = `onboarding-org-${Date.now()}`;
			await page.goto("/onboarding");
			await page.getByRole("button", { name: /continue/i }).click();
			await page.getByLabel(/organization name/i).fill(slug);
			await markDocument(page);
			await page.getByRole("button", { name: /create organization/i }).click();
			const goToDashboard = page.getByRole("button", {
				name: /go to dashboard/i,
			});
			await expect(goToDashboard).toBeVisible({ timeout: 10_000 });
			// Onboarding has no sidebar (focused route); the switcher is
			// checked once the shell is back, below.
			await expect(page.locator('[data-sidebar="sidebar"]')).toHaveCount(0);

			await goToDashboard.click();
			// Regression: finishing went to the personal /dashboard although
			// the new org was already the session's active org.
			await expect(page).toHaveURL(
				new RegExp(`/organizations/${slug}/dashboard$`),
				{ timeout: 15_000 },
			);
			// Regression: the switcher kept the zero-org link after creating.
			await expect(
				page.locator('[data-sidebar="header"]').getByRole("link", {
					name: /^organizations$/i,
				}),
			).toBeHidden();
			await expectActiveOrg(page, { name: slug, slug });
		} finally {
			await user.cleanup();
		}
	});
});

test.describe("onboarding — a focused flow without the sidebar", () => {
	freshTest(
		"onboarding hides the sidebar and offers sign-out; the dashboard brings the shell back",
		async ({ fresh, page, isMobile }) => {
			const onboarding = fresh.page;
			await onboarding.goto("/onboarding");
			await expect(onboarding.getByLabel(/full name/i)).toBeVisible({
				timeout: 10_000,
			});
			await expect(onboarding.locator('[data-sidebar="sidebar"]')).toHaveCount(
				0,
			);
			await expect(onboarding.locator('[data-sidebar="trigger"]')).toHaveCount(
				0,
			);
			await expect(
				onboarding.getByRole("button", { name: /toggle navigation/i }),
			).toHaveCount(0);
			await expect(
				onboarding.getByTestId("focused-sign-out").locator("visible=true"),
			).toHaveCount(1);

			// An onboarded user (the seeded admin) gets the full shell.
			await page.goto("/dashboard");
			await expect(page.getByTestId("focused-sign-out")).toHaveCount(0);
			if (isMobile) {
				await expect(
					page.getByRole("button", { name: /toggle navigation/i }),
				).toBeVisible();
			} else {
				await expect(page.locator('[data-sidebar="sidebar"]')).toBeVisible();
			}
		},
	);

	test("finishing onboarding brings the sidebar back without a reload", async ({
		browser,
		baseURL,
		request,
		isMobile,
	}) => {
		test.skip(isMobile, "The sidebar is a sheet on mobile");
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const { page } = user;
			await page.goto("/onboarding");
			await expect(page.locator('[data-sidebar="sidebar"]')).toHaveCount(0);
			await markDocument(page);
			await page.getByRole("button", { name: /continue/i }).click();
			if (ORGS_MODE !== "off") {
				await page.getByRole("button", { name: /skip for now/i }).click();
			}
			await page.getByRole("button", { name: /go to dashboard/i }).click();
			await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
			await expect(page.locator('[data-sidebar="sidebar"]')).toBeVisible();
			await expect(page.getByTestId("focused-sign-out")).toHaveCount(0);
			await expectNoReload(page);
		} finally {
			await user.cleanup();
		}
	});

	test("sign-out on onboarding ends the session", async ({
		browser,
		baseURL,
		request,
	}) => {
		const user = await createFreshUser({
			browser,
			baseURL: baseURL ?? "",
			admin: request,
		});
		try {
			const { page } = user;
			await page.goto("/onboarding");
			await page
				.getByTestId("focused-sign-out")
				.locator("visible=true")
				.click();
			await expect(page).toHaveURL(/\/auth\/sign-in/, { timeout: 15_000 });
			await page.goto("/onboarding");
			await expect(page).toHaveURL(/\/auth\/sign-in/);
		} finally {
			await user.cleanup();
		}
	});
});
