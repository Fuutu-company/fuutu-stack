import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/**
 * The notification inbox lives in the bell: a dropdown on desktop, a
 * bottom sheet on phones. There is no notifications page — old links land
 * on the dashboard with the bell open. Every test leaves the seeded
 * read/unread state as it found it.
 */

async function openBell(page: Page, isMobile: boolean): Promise<Locator> {
	await page
		.getByRole("button", { name: /^notifications/i })
		.filter({ visible: true })
		.click();
	const panel = isMobile ? page.getByRole("dialog") : page.getByRole("menu");
	await expect(panel).toBeVisible({ timeout: 10_000 });
	return panel;
}

test.describe("notification bell", () => {
	test("the old /notifications URL opens the bell on the dashboard", async ({
		page,
		isMobile,
	}) => {
		await page.goto("/notifications");
		await expect(page).toHaveURL(/\/dashboard$/, { timeout: 10_000 });
		const panel = isMobile ? page.getByRole("dialog") : page.getByRole("menu");
		await expect(panel).toBeVisible({ timeout: 10_000 });
		await expect(panel.getByText(/^notifications$/i).first()).toBeVisible();
	});

	test("the sidebar has no notifications item", async ({ page, isMobile }) => {
		test.skip(isMobile, "Sidebar navigation works differently on mobile");
		await page.goto("/dashboard");
		const sidebar = page.locator("[data-sidebar='sidebar']");
		await expect(
			sidebar.getByRole("link", { name: /^dashboard$/i }),
		).toBeVisible({ timeout: 10_000 });
		await expect(
			sidebar.getByRole("link", { name: /^notifications$/i }),
		).toHaveCount(0);
	});

	test("groups items and toggles read state optimistically", async ({
		page,
		isMobile,
	}) => {
		await page.goto("/dashboard");
		const panel = await openBell(page, isMobile);
		await expect(panel.locator("[data-notification-id]").first()).toBeVisible({
			timeout: 10_000,
		});
		await expect(panel.getByText(/^(today|earlier)$/i).first()).toBeVisible();

		const row = panel.locator("[data-notification-id]").first();
		const wasUnread = (await row.getAttribute("data-unread")) !== null;
		const first = wasUnread ? /^mark as read$/i : /^mark as unread$/i;
		const second = wasUnread ? /^mark as unread$/i : /^mark as read$/i;

		const action = isMobile ? "button" : "menuitem";
		const expectUnread = async (unread: boolean) => {
			if (unread) await expect(row).toHaveAttribute("data-unread", "true");
			else await expect(row).not.toHaveAttribute("data-unread");
		};

		await row.getByRole(action, { name: first }).click();
		await expectUnread(!wasUnread);
		// The panel stays open after a row action.
		await expect(panel).toBeVisible();

		await row.getByRole(action, { name: second }).click();
		await expectUnread(wasUnread);
	});

	test("clicking a linked item marks it read and follows the link", async ({
		page,
		isMobile,
	}) => {
		await page.goto("/dashboard");
		const panel = await openBell(page, isMobile);
		const row = panel
			.locator("[data-notification-id]")
			.filter({ has: page.locator("a[href='/settings/api-keys']") });
		await expect(row).toBeVisible({ timeout: 10_000 });
		const id = await row.getAttribute("data-notification-id");
		const wasUnread = (await row.getAttribute("data-unread")) !== null;

		await row.locator("a").click();
		await expect(page).toHaveURL(/\/settings\/api-keys$/, { timeout: 10_000 });
		await expect(panel).toBeHidden();

		// Read now; restore the seeded state when it was unread before.
		const again = await openBell(page, isMobile);
		const same = again.locator(`[data-notification-id='${id}']`);
		await expect(same).not.toHaveAttribute("data-unread");
		if (wasUnread) {
			await same
				.getByRole(isMobile ? "button" : "menuitem", {
					name: /^mark as unread$/i,
				})
				.click();
			await expect(same).toHaveAttribute("data-unread", "true");
		}
	});

	test("the panel is keyboard operable and closes with Escape", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "Keyboard navigation is a desktop concern");
		await page.goto("/dashboard");
		const bell = page
			.getByRole("button", { name: /^notifications/i })
			.filter({ visible: true });
		await bell.focus();
		await page.keyboard.press("Enter");
		const menu = page.getByRole("menu");
		await expect(menu).toBeVisible({ timeout: 10_000 });
		// Radix moves focus into the menu right after it opens; an arrow key
		// pressed before that lands on the trigger.
		await expect
			.poll(() =>
				page.evaluate(() =>
					Boolean(document.activeElement?.closest('[role="menu"]')),
				),
			)
			.toBe(true);
		// The list loads after the menu opens; under load an arrow key pressed
		// before its items exist has nothing to move to.
		await expect(menu.getByRole("menuitem").first()).toBeVisible({
			timeout: 10_000,
		});
		await page.keyboard.press("ArrowDown");
		await expect(menu.locator(":focus")).toHaveCount(1);
		await page.keyboard.press("Escape");
		await expect(menu).toBeHidden();
		await expect(bell).toBeFocused();
	});
});
