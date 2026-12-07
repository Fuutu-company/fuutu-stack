import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { createFreshUser, finishOnboardingAsOrgMember } from "./fresh-user";

const PASSWORD = "FreshPassword!2345";

/** The org is created first, so this works in every organizations mode. */
async function onboardAsOwner(
	page: Page,
	baseURL: string | undefined,
): Promise<{ id: string; headers: { origin: string } }> {
	const headers = { origin: new URL(baseURL ?? "").origin };
	const created = await page.request.post("/api/organizations", {
		data: {
			name: "Account Deletion Org",
			slug: `e2e-delete-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
		},
		headers,
	});
	expect(created.ok(), await created.text()).toBe(true);
	await finishOnboardingAsOrgMember(page);
	return { id: ((await created.json()) as { id: string }).id, headers };
}

test.describe("deleting the account", () => {
	test("a wrong password says so; the right one deletes and confirms it on sign-in", async ({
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
			// A sole owner cannot delete the account: delete the org first.
			const org = await onboardAsOwner(page, baseURL);
			const deleted = await page.request.delete(
				`/api/organizations/${org.id}`,
				{ headers: org.headers },
			);
			expect(deleted.ok(), await deleted.text()).toBe(true);
			await page.goto("/settings?tab=danger");
			const password = page.getByLabel("Confirm password");
			const confirm = async () => {
				await page.getByRole("button", { name: "Delete account" }).click();
				await page
					.getByRole("dialog")
					.getByRole("button", { name: /yes, delete/i })
					.click();
			};

			await password.fill("NotMyPassword!2345");
			await confirm();
			await expect(page.getByText(/password is not correct/i)).toBeVisible();
			await expect(page.getByText(/could not delete account/i)).toHaveCount(0);

			await password.fill(PASSWORD);
			await confirm();
			await expect(page).toHaveURL(/\/auth\/sign-in/, { timeout: 15_000 });
			await expect(page.getByText(/your account was deleted/i)).toBeVisible();
		} finally {
			await user.cleanup();
		}
	});

	// Better Auth must not delete the password and sessions before the sole-owner guard refuses.
	test("a sole owner is told to transfer first and can still sign in with the same password", async ({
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
			const { page, email } = user;
			const { headers } = await onboardAsOwner(page, baseURL);

			await page.goto("/settings?tab=danger");
			await page.getByLabel("Confirm password").fill(PASSWORD);
			await page.getByRole("button", { name: "Delete account" }).click();
			await page
				.getByRole("dialog")
				.getByRole("button", { name: /yes, delete/i })
				.click();
			await expect(
				page.getByText(/transfer ownership or delete the organization first/i),
			).toBeVisible();

			const signedOut = await page.request.post("/api/auth/sign-out", {
				data: {},
				headers,
			});
			expect(signedOut.ok(), await signedOut.text()).toBe(true);
			await page.goto("/auth/sign-in");
			await page.getByLabel("Email").fill(email);
			await page.getByLabel("Password").fill(PASSWORD);
			await page.getByRole("button", { name: "Sign in", exact: true }).click();
			await expect(page).toHaveURL(/\/dashboard|\/organizations\//, {
				timeout: 15_000,
			});
		} finally {
			await user.cleanup();
		}
	});
});
