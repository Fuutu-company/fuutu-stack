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

	// Below `md` the home header moves the language select out of the bar
	// into its "Toggle menu" panel; it must stay reachable there.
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

	test("the 404 page has its own, translated title (not Next's default)", async ({
		page,
	}) => {
		const titles: string[] = [];
		for (const locale of LOCALES) {
			await page.goto(`${localePrefix(locale)}/docs/this-page-does-not-exist`);
			const title = await page.title();
			expect(title).not.toMatch(/404: This page could not be found/);
			expect(title.trim()).not.toBe("");
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
			titles.push(title);
		}
		// One title per language.
		expect(new Set(titles).size).toBe(LOCALES.length);
	});
});

test.describe("search index", () => {
	test("results show page text, never raw component props (QA B23)", async ({
		request,
	}) => {
		for (const query of ["Getting", "Card", "start", "guide", "api"]) {
			const res = await request.get(`/api/search?query=${query}`);
			expect(res.status()).toBe(200);
			const hits = (await res.json()) as { content: string }[];
			for (const hit of hits) {
				expect(hit.content, query).not.toMatch(/<\w+[^>]*\s(href|icon)=/);
			}
		}
	});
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

/**
 * The top bar of the docs home and of every docs page: the same controls
 * in the same order — search, theme toggle, GitHub, language. On phones the
 * bar keeps the search and a menu button; the menu (the home's panel, the
 * docs pages' sidebar drawer) holds theme, GitHub and language in that order.
 */
const TOP_BAR_PAGES = ["/", "/docs/getting-started/introduction"];
const THEME = /toggle theme|farbschema/i;
const GITHUB = /github/i;
const LANGUAGE = /switch language|sprache wechseln/i;

/** Opens the phone menu of the page and returns it. */
async function openPhoneMenu(page: Page, path: string) {
	if (path === "/") {
		await page
			.locator("#nd-nav")
			.getByRole("button", { name: /toggle menu|menü/i })
			.click();
		return page.locator("#nd-nav");
	}
	return openSidebar(page, true);
}

test.describe("top bar on desktop", () => {
	test.use({ viewport: { width: 1280, height: 800 } });

	for (const path of TOP_BAR_PAGES) {
		test(`${path}: search, theme, GitHub, language — in this order`, async ({
			page,
		}) => {
			await page.goto(path);
			const bar = page.locator("[data-docs-top-bar]").filter({ visible: true });
			await expect(bar).toHaveCount(1);
			const controls = bar.locator("a, button").filter({ visible: true });
			await expect(controls).toHaveCount(4);
			await expect(controls.nth(0)).toHaveAccessibleName(/search|suche/i);
			await expect(controls.nth(1)).toHaveAccessibleName(THEME);
			await expect(controls.nth(2)).toHaveAccessibleName(GITHUB);
			await expect(controls.nth(3)).toHaveAccessibleName(LANGUAGE);
		});
	}

	test("the docs sidebar holds no search and no language switch", async ({
		page,
	}) => {
		await page.goto("/docs/getting-started/introduction");
		const sidebar = page.locator("#nd-sidebar");
		await expect(sidebar.locator("a[href]").first()).toBeVisible();
		await expect(sidebar.getByRole("button", { name: LANGUAGE })).toHaveCount(
			0,
		);
		await expect(sidebar.locator("[data-search-full]")).toHaveCount(0);
	});
});

test.describe("top bar on a phone", () => {
	test.use({ viewport: { width: 375, height: 812 } });

	for (const path of TOP_BAR_PAGES) {
		test(`${path}: search in the bar; theme, GitHub, language in the menu`, async ({
			page,
		}) => {
			await page.goto(path);
			await expect(
				page.getByRole("button", { name: /open search|suche öffnen/i }).first(),
			).toBeVisible();
			await expect(
				page.locator("[data-docs-top-bar]").filter({ visible: true }),
			).toHaveCount(0);

			const menu = await openPhoneMenu(page, path);
			const bar = menu.locator("[data-docs-top-bar]").filter({ visible: true });
			await expect(bar).toHaveCount(1);
			const controls = bar.locator("a, button").filter({ visible: true });
			await expect(controls).toHaveCount(3);
			await expect(controls.nth(0)).toHaveAccessibleName(THEME);
			await expect(controls.nth(1)).toHaveAccessibleName(GITHUB);
			await expect(controls.nth(2)).toHaveAccessibleName(LANGUAGE);
		});
	}

	test("the home menu closes on Escape and on a click outside", async ({
		page,
	}) => {
		await page.goto("/");
		const toggle = page
			.locator("#nd-nav")
			.getByRole("button", { name: /toggle menu|menü/i });
		const theme = page
			.locator("#nd-nav")
			.getByRole("button", { name: THEME })
			.filter({ visible: true });
		await toggle.click();
		await expect(theme).toHaveCount(1);
		await page.keyboard.press("Escape");
		await expect(theme).toHaveCount(0);
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await page.mouse.click(200, 600);
		await expect(toggle).toHaveAttribute("aria-expanded", "false");
	});

	test("the language switch in the docs drawer switches the locale", async ({
		page,
	}) => {
		const other = LOCALES.find((locale) => locale !== DEFAULT_LOCALE);
		test.skip(!other, "only one locale is enabled");
		await page.goto("/docs/getting-started/introduction");
		const menu = await openPhoneMenu(page, "/docs");
		await menu.getByRole("button", { name: LANGUAGE }).click();
		const label = new RegExp(
			`^${(i18nConfig.locales as Record<string, { label: string }>)[other as string].label}`,
			"i",
		);
		await page.getByRole("menuitemradio", { name: label }).click();
		await expect(page).toHaveURL(
			new RegExp(`/${other}/docs/getting-started/introduction$`),
		);
		await expect(page.locator("html")).toHaveAttribute("lang", other as string);
	});
});
