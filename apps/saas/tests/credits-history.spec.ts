import { featureOff } from "./features";
import { expect, test } from "./fixtures";

// Usage counts down and reads as usage; grants count up with their own label.
test.describe("credits usage history", () => {
	test.skip(...featureOff("credits"));

	test("usage is negative and labelled usage", async ({ page }) => {
		await page.goto("/organizations/acme/settings/credits");
		await expect(
			page.getByRole("heading", { name: "Usage history" }),
		).toBeVisible({ timeout: 15_000 });

		const usage = page
			.getByTestId("credit-event")
			.filter({ has: page.getByText("Usage", { exact: true }) });
		await expect(usage.first()).toBeVisible();
		for (const amount of await usage
			.getByTestId("credit-event-amount")
			.allTextContents()) {
			expect(amount).toMatch(/^−\d{1,3}(,\d{3})*$/);
		}
		await expect(
			page
				.getByTestId("credit-event")
				.filter({ has: page.getByText("Monthly", { exact: true }) }),
		).toHaveCount(0);
	});
});
