import { featureOff } from "./features";
import { expect, test } from "./fixtures";

/**
 * The credits usage history: usage counts down and reads as usage, grants
 * count up with their own label. Regression (QA B08): every row showed
 * "+<amount>" and usage was labelled "Monthly" — the seeded Acme usage too
 * (seeded while Acme is on the demo plan, as in CI).
 */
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
			// Formatted for the locale (en: 1,234) — QA N3.
			expect(amount).toMatch(/^−\d{1,3}(,\d{3})*$/);
		}
		// Usage never borrows a grant's label.
		await expect(
			page
				.getByTestId("credit-event")
				.filter({ has: page.getByText("Monthly", { exact: true }) }),
		).toHaveCount(0);
	});
});
