import { consentBannerVisible } from "@fuutu/analytics";
import { expect, type Page, test } from "@playwright/test";

// Base Playwright `test` on purpose: the shared fixture pre-accepts consent.

const banner = (page: Page) => page.getByRole("dialog", { name: /analytics/i });

// Skips only when this run's analytics config switches the banner off.
const BANNER_OFF: [boolean, string] = [
	!consentBannerVisible(),
	"Consent banner switched off by the analytics config",
];

async function gotoWithBanner(page: Page, path: string) {
	await page.goto(path);
	await expect(banner(page)).toBeVisible({ timeout: 10_000 });
}

function overflow(page: Page): Promise<number> {
	return page.evaluate(
		() => (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight,
	);
}

async function endClearsBanner(page: Page, selector: string): Promise<boolean> {
	return page.evaluate((selector) => {
		window.scrollTo(0, document.scrollingElement?.scrollHeight ?? 0);
		const end = [...document.querySelectorAll(selector)].at(-1);
		const bannerEl = document.querySelector('[role="dialog"]');
		if (!end || !bannerEl) throw new Error(`missing ${selector} or banner`);
		return (
			end.getBoundingClientRect().bottom <=
			bannerEl.getBoundingClientRect().top + 1
		);
	}, selector);
}

test.describe("consent banner scroll room", () => {
	test.skip(...BANNER_OFF);
	// Signed out: the auth pages would otherwise redirect to the dashboard.
	test.use({ storageState: { cookies: [], origins: [] } });

	test("adds no scroll room on sign-in at 1280px when it fits", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 873 });
		await gotoWithBanner(page, "/auth/sign-in");
		// The banner's spacer must not make a full-height page scroll into blank space.
		await expect.poll(() => overflow(page)).toBeLessThanOrEqual(1);
	});

	test("follows client-side navigation between long and short pages", async ({
		page,
	}) => {
		// Sign-in overflows at 1280×720, forgot-password fits; the banner survives navigation, so its room is recomputed per page.
		await page.setViewportSize({ width: 1280, height: 720 });
		await gotoWithBanner(page, "/auth/sign-in");
		const formEnd = "form button[type='submit']";
		await expect.poll(() => endClearsBanner(page, formEnd)).toBe(true);

		await page.getByRole("link", { name: /forgot your password/i }).click();
		await expect(page).toHaveURL(/\/auth\/forgot-password/);
		await expect(banner(page)).toBeVisible();
		await expect.poll(() => overflow(page)).toBeLessThanOrEqual(1);

		await page.getByRole("link", { name: /^sign in$/i }).click();
		await expect(page).toHaveURL(/\/auth\/sign-in/);
		await expect.poll(() => endClearsBanner(page, formEnd)).toBe(true);
	});

	test("reserves room when content grows after load, and drops it again", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 873 });
		await gotoWithBanner(page, "/auth/sign-in");
		await expect.poll(() => overflow(page)).toBeLessThanOrEqual(1);

		await page.evaluate(() => {
			const late = document.createElement("div");
			late.id = "late-content";
			late.style.height = "600px";
			// Last element of the page content: the auth layout wrapper.
			let wrapper = document.querySelector("form") as HTMLElement | null;
			while (
				wrapper?.parentElement &&
				wrapper.parentElement !== document.body &&
				wrapper.parentElement.getBoundingClientRect().height > 0
			) {
				wrapper = wrapper.parentElement;
			}
			wrapper?.append(late);
		});
		await expect.poll(() => endClearsBanner(page, "#late-content")).toBe(true);

		await page.evaluate(() =>
			document.getElementById("late-content")?.remove(),
		);
		await expect.poll(() => overflow(page)).toBeLessThanOrEqual(1);
	});
});

async function decide(page: Page) {
	await banner(page)
		.getByRole("button", { name: /^(ok|accept)$/i })
		.click();
	await expect(banner(page)).toBeHidden();
}

test.describe("privacy settings", () => {
	test.skip(...BANNER_OFF);
	test.describe("signed out", () => {
		test.use({ storageState: { cookies: [], origins: [] } });

		test("the auth pages' footer link reopens the banner", async ({ page }) => {
			await gotoWithBanner(page, "/auth/sign-in");
			await decide(page);

			await page.getByRole("button", { name: /^privacy settings$/i }).click();
			await expect(banner(page)).toBeVisible();
		});
	});

	test("the user menu reopens the banner", async ({ page, isMobile }) => {
		test.skip(isMobile, "Opens the desktop sidebar user menu");
		await gotoWithBanner(page, "/dashboard");
		await decide(page);

		const footer = page.locator("[data-sidebar='footer']");
		await expect(footer.getByText(/@/)).toBeVisible({ timeout: 10_000 });
		await footer.getByRole("button").click();
		await page.getByRole("menuitem", { name: /^privacy settings$/i }).click();
		await expect(banner(page)).toBeVisible();
	});
});
