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
});
