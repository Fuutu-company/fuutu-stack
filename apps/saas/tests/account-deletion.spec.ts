import { expect, test } from "./fixtures";
import { createFreshUser, finishOnboardingWithoutOrg } from "./fresh-user";

const PASSWORD = "FreshPassword!2345";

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
			await finishOnboardingWithoutOrg(page);
			await page.goto("/settings?tab=danger");
			const password = page.getByLabel("Confirm password");
			const confirm = async () => {
				await page.getByRole("button", { name: "Delete account" }).click();
				await page
					.getByRole("dialog")
					.getByRole("button", { name: /yes, delete/i })
					.click();
			};

			// Regression (QA B20): a wrong password showed the generic
			// "Could not delete account."
			await password.fill("NotMyPassword!2345");
			await confirm();
			await expect(page.getByText(/password is not correct/i)).toBeVisible();
			await expect(page.getByText(/could not delete account/i)).toHaveCount(0);

			// Regression (QA B20): sign-in appeared without any confirmation.
			await password.fill(PASSWORD);
			await confirm();
			await expect(page).toHaveURL(/\/auth\/sign-in/, { timeout: 15_000 });
			await expect(page.getByText(/your account was deleted/i)).toBeVisible();
		} finally {
			await user.cleanup();
		}
	});

	// Regression (QA K1): the sole-owner guard answered "transfer first",
	// but Better Auth had already deleted the password and every session —
	// the user was locked out.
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
			const headers = { origin: new URL(baseURL ?? "").origin };
			await finishOnboardingWithoutOrg(page);
			const slug = `e2e-k1-${Date.now()}`;
			const created = await page.request.post("/api/organizations", {
				data: { name: "K1 Sole Owner", slug },
				headers,
			});
			expect(created.ok(), await created.text()).toBe(true);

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
