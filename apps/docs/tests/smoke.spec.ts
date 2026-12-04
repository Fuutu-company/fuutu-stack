import type { Page } from "@playwright/test";
import { i18nConfig } from "../../../packages/i18n/config";
import {
	DEFAULT_LOCALE,
	expect,
	LOCALES,
	localePrefix,
	test,
} from "./fixtures";

/**
 * Smoke tests for the docs site: home, the docs layout (sidebar + table of
 * contents), unknown pages and console errors. Assertions check structure,
 * not wording, so they survive replacing the demo content.
 */

/**
 * The docs sidebar: the desktop column, or on phones the drawer behind the
 * sidebar toggle (fumadocs renders `#nd-sidebar-mobile` once it opens).
 */
async function openSidebar(page: Page, isMobile: boolean) {
	if (!isMobile) return page.locator("#nd-sidebar");
	await page
		.locator('button[aria-controls="nd-sidebar-mobile"]')
		.first()
		.click();
	return page.locator("#nd-sidebar-mobile");
}

/** Opens the first nested docs page through the sidebar (folders start collapsed). */
async function openNestedPageFromSidebar(page: Page, isMobile: boolean) {
	const sidebar = await openSidebar(page, isMobile);
	await expect(sidebar.locator('a[href*="/docs"]').first()).toBeVisible();
	const nested = sidebar.locator('a[href*="/docs/"]');
	if ((await nested.count()) === 0) {
		// A collapsed folder — not a popover trigger like the language switch.
		await sidebar
			.locator('button[aria-expanded="false"]:not([aria-haspopup])')
			.first()
			.click();
	}
	await nested.first().click();
	await expect(page).toHaveURL(/\/docs\/.+/);
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

test.describe("page loads", () => {
	test("docs home returns 200 and links into the docs", async ({ page }) => {
		const res = await page.goto("/");
		expect(res?.status()).toBe(200);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(page.locator('main a[href$="/docs"]').first()).toBeVisible();
	});

	for (const locale of LOCALES) {
		test(`${locale}: /docs returns 200 — every enabled locale`, async ({
			page,
		}) => {
			const res = await page.goto(`${localePrefix(locale)}/docs`);
			expect(res?.status()).toBe(200);
			await expect(page.locator("html")).toHaveAttribute("lang", locale);
		});
	}
});

test.describe("docs layout", () => {
	test("a docs page renders the sidebar and the table of contents", async ({
		page,
		isMobile,
	}) => {
		await page.goto("/docs");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

		const sidebar = await openSidebar(page, isMobile);
		await expect(sidebar.locator('a[href*="/docs"]').first()).toBeVisible();
		const tocLinks = page.locator('#nd-toc a[href^="#"]');
		// Desktop shows the TOC column; on phones it sits behind a popover.
		if (isMobile) await expect(tocLinks.first()).toBeAttached();
		else await expect(tocLinks.first()).toBeVisible();
	});

	test("a sidebar link opens another docs page", async ({ page, isMobile }) => {
		await page.goto("/docs");
		await openNestedPageFromSidebar(page, isMobile);
	});

	test("the header button and Ctrl/Cmd+B collapse the desktop sidebar", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "phones open the sidebar as a sheet");
		await page.goto("/docs");
		const sidebar = page.locator("#nd-sidebar");
		const toggle = page.locator('header button[aria-controls="nd-sidebar"]');
		await expect(sidebar).toHaveAttribute("data-collapsed", "false");

		await toggle.click();
		await expect(sidebar).toHaveAttribute("data-collapsed", "true");
		await expect(toggle).toHaveAttribute("aria-expanded", "false");

		await page.keyboard.press("ControlOrMeta+b");
		await expect(sidebar).toHaveAttribute("data-collapsed", "false");
	});
});

test.describe("docs home", () => {
	test("lists the sidebar's sections and the first pages to read", async ({
		page,
	}) => {
		await page.goto("/");
		for (const block of ["sections", "start"]) {
			await expect(
				page.locator(`[data-docs-home="${block}"] a[href*="/docs/"]`).first(),
			).toBeVisible();
		}
	});
});

test.describe("docs home on a phone", () => {
	test.use({ viewport: { width: 375, height: 812 } });

	// Below `lg` Fumadocs moves the language select out of the header row
	// into the navbar's "Toggle Menu" panel; it must stay reachable there.
	const OTHER = LOCALES.find((locale) => locale !== DEFAULT_LOCALE);
	test("the language select is reachable from the navbar menu and switches", async ({
		page,
	}) => {
		test.skip(!OTHER, "only one locale is enabled");
		const other = OTHER as string;
		const label = (i18nConfig.locales as Record<string, { label: string }>)[
			other
		].label;
		await page.goto("/");
		const nav = page.locator("#nd-nav");
		const languageButton = nav
			.getByRole("button", { name: /switch language|sprache wechseln/i })
			.filter({ visible: true });
		await expect(languageButton).toHaveCount(0);

		await nav.getByRole("button", { name: /toggle menu|menü/i }).click();
		await expect(languageButton).toHaveCount(1);
		await languageButton.click();

		// Fumadocs' popover lists buttons; the shared menu lists radio items.
		const name = new RegExp(`^${label}`, "i");
		await page
			.getByRole("menuitemradio", { name })
			.or(page.getByRole("button", { name }))
			.first()
			.click();
		await expect(page).toHaveURL(new RegExp(`/${other}/?$`));
		await expect(page.locator("html")).toHaveAttribute("lang", other);
	});
});

test.describe("not found", () => {
	for (const path of [
		"/docs/this-page-does-not-exist",
		`/${DEFAULT_LOCALE}/docs/getting-started/this-page-does-not-exist`,
	]) {
		test(`unknown doc ${path} answers 404`, async ({ page }) => {
			const res = await page.goto(path);
			expect(res?.status()).toBe(404);
		});
	}
});

test.describe("console", () => {
	test("home, docs pages and the 404 page log no console errors", async ({
		page,
		consoleErrors,
		isMobile,
	}) => {
		for (const path of ["/", "/docs/this-page-does-not-exist", "/docs"]) {
			await page.goto(path);
			await page.waitForLoadState("load");
		}
		await openNestedPageFromSidebar(page, isMobile);
		// Link prefetches run after load — wait until they have answered.
		await page.waitForLoadState("networkidle");
		expect(consoleErrors).toEqual([]);
	});
});
