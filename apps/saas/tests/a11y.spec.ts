import AxeBuilder from "@axe-core/playwright";
import { config } from "@fuutu/config";
import { expect, test } from "./fixtures";

// axe-core scan of key routes for WCAG 2.0 A/AA violations.

test.describe("accessibility", () => {
	test.use({ storageState: { cookies: [], origins: [] } });

	test("/auth/sign-in has no critical a11y violations", async ({ page }) => {
		await page.goto("/auth/sign-in");
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});

	test("/auth/sign-up has no critical a11y violations", async ({ page }) => {
		await page.goto("/auth/sign-up");
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});

	test("/auth/forgot-password has no critical a11y violations", async ({
		page,
	}) => {
		await page.goto("/auth/forgot-password");
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});
});

test.describe("authenticated routes accessibility", () => {
	test("/dashboard has no critical a11y violations", async ({ page }) => {
		await page.goto("/dashboard");
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});

	test("the organization home has no critical a11y violations", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/dashboard");
		await expect(page.getByTestId("org-home")).toBeVisible({
			timeout: 15_000,
		});
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});

	test("/settings has no critical a11y violations", async ({ page }) => {
		await page.goto("/settings");
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});

	test("/design has no critical a11y violations", async ({ page }) => {
		test.skip(!config.features.designSystem, "/design is turned off");
		await page.goto("/design");
		await expect(
			page.getByRole("heading", { level: 1, name: /^design system$/i }),
		).toBeVisible({ timeout: 10_000 });
		// Contrast badges are measured after hydration.
		await expect(
			page.locator("[data-testid='contrast-badge'][data-pass='pending']"),
		).toHaveCount(0);
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});

	test("/design has no critical a11y violations in dark mode", async ({
		page,
	}) => {
		test.skip(!config.features.designSystem, "/design is turned off");
		await page.addInitScript(() => localStorage.setItem("theme", "dark"));
		await page.goto("/design");
		await expect(page.locator("html")).toHaveClass(/dark/);
		await expect(
			page.locator("[data-testid='contrast-badge'][data-pass='pending']"),
		).toHaveCount(0);
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});

	test("/organizations has no critical a11y violations", async ({ page }) => {
		await page.goto("/organizations");
		const accessibilityScanResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa"])
			.analyze();
		expect(accessibilityScanResults.violations).toEqual([]);
	});
});
