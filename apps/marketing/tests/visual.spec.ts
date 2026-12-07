import { isKitPathEnabled } from "../src/lib/kit-routes";
import { DEFAULT_LOCALE, LOCALES, OTHER_LOCALES } from "./locales";
import { FIRST_POST_SLUG, NO_PUBLISHED_POST } from "./posts";
import {
	expect,
	expectVisual,
	scrollThroughPage,
	test,
} from "./visual-helpers";

/**
 * Each viewport is shot by one project class only (`isMobile` skips), else
 * every combo would be doubled. Baselines live in
 * .fuutu/visual-baselines/marketing/; CI regenerates them on PRs.
 * Docs: testing/visual-regression
 */

const KIT_PAGES: readonly { path: string | null; name: string }[] = [
	{ path: "", name: "marketing--landing" },
	{ path: "/pricing", name: "marketing--pricing" },
	{ path: "/blog", name: "marketing--blog" },
	{
		path: FIRST_POST_SLUG ? `/blog/${FIRST_POST_SLUG}` : null,
		name: "marketing--blog-post",
	},
	{ path: "/changelog", name: "marketing--changelog" },
	{ path: "/contact", name: "marketing--contact" },
	{ path: "/legal/privacy", name: "legal--privacy" },
	{ path: "/legal/terms", name: "legal--terms" },
	{ path: "/legal/imprint", name: "legal--imprint" },
];

const PAGES = KIT_PAGES.filter(
	({ path }) => path === null || isKitPathEnabled(path),
);

const VIEWPORTS = [
	{ width: 1280, height: 720, label: "desktop" },
	{ width: 768, height: 1024, label: "tablet" },
	{ width: 375, height: 812, label: "mobile" },
] as const;

test.describe("visual regression — marketing pages", {
	tag: "@kit-demo",
}, () => {
	for (const locale of LOCALES) {
		for (const { path, name } of PAGES) {
			test(`${locale} ${name} desktop matches baseline`, async ({
				page,
				isMobile,
			}) => {
				test.skip(isMobile, "desktop baselines are shot by desktop projects");
				test.skip(path === null, NO_PUBLISHED_POST);
				await page.goto(`/${locale}${path}`);
				await page.waitForLoadState("domcontentloaded");
				await scrollThroughPage(page);
				await expectVisual(page, `${name}-${locale}-desktop.png`, {
					fullPage: true,
				});
			});
		}
	}

	// Other locales share the layout.

	const ALL_KEY_PAGES = [
		{ path: "", name: "marketing--landing" },
		{ path: "/pricing", name: "marketing--pricing" },
		{ path: "/blog", name: "marketing--blog" },
		{ path: "/contact", name: "marketing--contact" },
	] as const;
	const KEY_PAGES = ALL_KEY_PAGES.filter(({ path }) => isKitPathEnabled(path));

	for (const viewport of VIEWPORTS) {
		if (viewport.label === "desktop") continue;

		for (const { path, name } of KEY_PAGES) {
			test(`${DEFAULT_LOCALE} ${name} ${viewport.label} matches baseline`, async ({
				page,
				isMobile,
			}) => {
				test.skip(
					viewport.label === "mobile" ? !isMobile : isMobile,
					`${viewport.label} baselines are shot by ${
						viewport.label === "mobile" ? "mobile" : "desktop"
					} projects`,
				);
				await page.setViewportSize({
					width: viewport.width,
					height: viewport.height,
				});
				await page.goto(`/${DEFAULT_LOCALE}${path}`);
				await page.waitForLoadState("domcontentloaded");
				await scrollThroughPage(page);
				await expectVisual(
					page,
					`${name}-${DEFAULT_LOCALE}-${viewport.label}.png`,
					{ fullPage: true },
				);
			});
		}
	}
});

test.describe("visual regression — components", { tag: "@kit-demo" }, () => {
	test("locale switcher dropdown matches baseline", async ({
		page,
		isMobile,
	}) => {
		test.skip(isMobile, "Desktop navbar switcher is hidden on mobile");
		test.skip(
			OTHER_LOCALES.length === 0,
			"switcher is hidden with a single enabled locale",
		);
		await page.goto(`/${DEFAULT_LOCALE}`);
		await page.waitForLoadState("domcontentloaded");
		await page
			.getByRole("button", { name: /switch language/i })
			.first()
			.click();
		const menu = page.getByRole("menu");
		await expect(menu).toBeVisible();
		await expectVisual(menu, "component--locale-switcher.png");
	});

	test("mobile nav menu matches baseline", async ({ page, isMobile }) => {
		test.skip(!isMobile, "mobile nav baselines are shot by mobile projects");
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto(`/${DEFAULT_LOCALE}`);
		await page.waitForLoadState("domcontentloaded");
		const toggle = page.getByRole("button", { name: /toggle menu/i });
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await expectVisual(
			page.locator("header").first(),
			"component--mobile-nav.png",
		);
	});
});
