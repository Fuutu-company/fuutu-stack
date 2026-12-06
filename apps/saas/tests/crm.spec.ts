import { featureOff } from "./features";
import { expect, test } from "./fixtures";

test.skip(...featureOff("crm"));

test.describe("CRM contacts", () => {
	test("crm page renders with title and new contact button", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/crm");
		expect(page.url()).not.toMatch(/\/auth\/sign-in/);

		await expect(page.getByRole("heading", { name: /^crm$/i })).toBeVisible({
			timeout: 10_000,
		});

		await expect(
			page
				.locator('[data-slot="page-header-actions"]')
				.getByRole("button", { name: /new contact/i }),
		).toBeVisible({ timeout: 10_000 });
	});

	test("can open the new contact dialog and fill the form", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/crm");

		const newContactButton = page.getByRole("button", {
			name: /new contact/i,
		});
		await expect(newContactButton).toBeVisible({ timeout: 10_000 });
		await newContactButton.click();

		await expect(
			page.getByRole("dialog", { name: /new contact/i }),
		).toBeVisible({ timeout: 10_000 });

		await expect(page.getByLabel(/full name/i)).toBeVisible({
			timeout: 10_000,
		});

		await expect(page.getByLabel(/email/i)).toBeVisible({ timeout: 10_000 });

		await expect(page.getByRole("combobox", { name: /status/i })).toBeVisible({
			timeout: 10_000,
		});
	});

	test("can create a contact and see it in the list", async ({ page }) => {
		const contactName = `QA Contact ${Date.now()}`;

		await page.goto("/organizations/acme/crm");

		const newContactButton = page.getByRole("button", {
			name: /new contact/i,
		});
		await expect(newContactButton).toBeVisible({ timeout: 10_000 });
		await newContactButton.click();

		const dialog = page.getByRole("dialog", { name: /new contact/i });
		await expect(dialog).toBeVisible({ timeout: 10_000 });

		await page.getByLabel(/full name/i).fill(contactName);
		await page
			.getByLabel(/email/i)
			.fill(`qa-contact-${Date.now()}@example.com`);

		await page.getByRole("button", { name: /^save$/i }).click();

		await expect(page.getByText(contactName)).toBeVisible({
			timeout: 10_000,
		});
	});

	test("blocks submit and shows a field error for invalid email", async ({
		page,
	}) => {
		await page.goto("/organizations/acme/crm");

		const newContactButton = page.getByRole("button", {
			name: /new contact/i,
		});
		await expect(newContactButton).toBeVisible({ timeout: 10_000 });
		await newContactButton.click();

		const dialog = page.getByRole("dialog", { name: /new contact/i });
		await expect(dialog).toBeVisible({ timeout: 10_000 });

		await page.getByLabel(/full name/i).fill("QA Invalid Email");
		await page.getByLabel(/email/i).fill("not-an-email");
		await page.getByRole("button", { name: /^save$/i }).click();

		// Client-side Zod validation keeps the dialog open and renders
		// a translated FieldError (role="alert") instead of submitting.
		await expect(dialog).toBeVisible();
		await expect(dialog.locator('[role="alert"]')).toBeVisible();
	});
});

test.describe("CRM is organization-only", () => {
	test("the personal sidebar offers no CRM; inside an org it does", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "Sidebar navigation works differently on mobile");
		const sidebar = page.locator("[data-sidebar='sidebar']");

		await page.goto("/dashboard");
		await expect(
			sidebar.getByRole("link", { name: /^dashboard$/i }),
		).toBeVisible({ timeout: 10_000 });
		await expect(sidebar.getByRole("link", { name: /^crm$/i })).toHaveCount(0);

		await page.goto("/organizations/acme/dashboard");
		await expect(sidebar.getByRole("link", { name: /^crm$/i })).toHaveAttribute(
			"href",
			"/organizations/acme/crm",
			{ timeout: 10_000 },
		);
	});

	// Regression: /crm showed the CRM of the session's active org — after
	// picking an org in the switcher and pressing Back, the personal page
	// listed that org's contacts with a "New contact" button.
	test("Back from an org's CRM never shows org contacts in the personal context", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "The org switcher lives in the desktop sidebar");
		const sidebar = page.locator("[data-sidebar='sidebar']");

		await page.goto("/dashboard");
		await expect(
			sidebar.getByRole("link", { name: /^dashboard$/i }),
		).toBeVisible({ timeout: 10_000 });

		// Pick the org in the switcher — this sets the session's active org.
		await sidebar.getByRole("button", { name: /personal/i }).click();
		await page.getByRole("menuitem", { name: /acme/i }).click();
		await expect(page).toHaveURL(/\/organizations\/acme\/dashboard$/);
		await sidebar.getByRole("link", { name: /^crm$/i }).click();
		await expect(page).toHaveURL(/\/organizations\/acme\/crm$/);
		await expect(
			page.getByRole("button", { name: /new contact/i }),
		).toBeVisible({ timeout: 10_000 });

		await page.goBack();
		await page.goBack();
		await expect(page).toHaveURL(/\/dashboard$/);
		await expect(page).not.toHaveURL(/\/organizations\//);
		await expect(sidebar.getByRole("link", { name: /^crm$/i })).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: /new contact/i }),
		).toHaveCount(0);

		// The old personal URL opens the last-used org's CRM — the org is in
		// the URL, so the data shown always matches it.
		await page.goto("/crm");
		await expect(page).toHaveURL(/\/organizations\/acme\/crm$/);
	});
});
