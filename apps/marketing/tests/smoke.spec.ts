import {
	isKitPathEnabled,
	isKitRouteEnabled,
	KIT_ROUTES,
	type KitRoute,
} from "../src/lib/kit-routes";
import { expect, test } from "./fixtures";
import {
	DEFAULT_LOCALE,
	LOCALES,
	localeLabel,
	localePrefix,
	OTHER_LOCALES,
} from "./locales";
import { FIRST_POST_SLUG } from "./posts";

/**
 * Smoke tests for the marketing site.
 * Covers all pages, both locales, nav interactions, and responsive checks.
 * Designed to be stable — assertions check for element presence, not exact text,
 * so downstream kit users don't get false failures after customizing content.
 */

const KIT_PAGES = [
	{ path: "", name: "home" },
	{ path: "/pricing", name: "pricing" },
	{ path: "/blog", name: "blog" },
	{ path: "/changelog", name: "changelog" },
	{ path: "/contact", name: "contact" },
	{ path: "/legal/privacy", name: "privacy" },
	{ path: "/legal/terms", name: "terms" },
	{ path: "/legal/imprint", name: "imprint" },
] as const;

/** Kit pages an app switched off (`appKitRoutes`) are asserted as gone below. */
const PAGES = KIT_PAGES.filter(({ path }) => isKitPathEnabled(path));

const SKIP_OFF = (route: KitRoute): [boolean, string] => [
	!isKitRouteEnabled(route),
	`${route} switched off in appKitRoutes`,
];

/** The first published post's path — only when the blog is served. */
const POST_PATHS =
	FIRST_POST_SLUG && isKitRouteEnabled("blog")
		? [`/blog/${FIRST_POST_SLUG}`]
		: [];

// ── Page load: both locales ─────────────────────────────────────────────

test.describe("page loads — all pages, every enabled locale", () => {
	for (const locale of LOCALES) {
		const prefix = localePrefix(locale);

		for (const { path, name } of PAGES) {
			test(`${locale}: /${name} returns 200`, async ({ page }) => {
				const url = `${prefix}${path}`;
				const res = await page.goto(url);
				expect(res?.status()).toBeLessThan(400);
			});
		}
	}
});

// ── Default locale (en) — no prefix ─────────────────────────────────────

test.describe("default locale routing", () => {
	// next-intl detects the locale from Accept-Language; speak the default one.
	test.use({ locale: DEFAULT_LOCALE });

	test("/ serves the default locale without prefix", async ({ page }) => {
		const res = await page.goto("/");
		expect(res?.status()).toBeLessThan(400);
		await expect(page).toHaveURL(/\/$/);
	});

	for (const locale of OTHER_LOCALES) {
		test(`a ${locale} browser is sent to /${locale}`, async ({ browser }) => {
			const context = await browser.newContext({ locale });
			try {
				const page = await context.newPage();
				await page.goto("/");
				await expect(page).toHaveURL(new RegExp(`/${locale}/?$`));
			} finally {
				await context.close();
			}
		});
	}

	for (const locale of OTHER_LOCALES) {
		test(`/${locale} keeps the locale prefix`, async ({ page }) => {
			const res = await page.goto(`/${locale}`);
			expect(res?.status()).toBeLessThan(400);
			await expect(page).toHaveURL(new RegExp(`/${locale}/?$`));
		});
	}
});

// ── Key content visibility ──────────────────────────────────────────────

test.describe("key content visible", () => {
	for (const locale of LOCALES) {
		test(`/${locale}/pricing renders pricing tiers`, async ({ page }) => {
			test.skip(...SKIP_OFF("pricing"));
			await page.goto(`/${locale}/pricing`);
			await expect(
				page.getByRole("heading", { name: /free|pro|enterprise/i }).first(),
			).toBeVisible();
		});
	}

	test(`/${DEFAULT_LOCALE}/blog renders post list or empty state`, async ({
		page,
	}) => {
		test.skip(...SKIP_OFF("blog"));
		await page.goto(`/${DEFAULT_LOCALE}/blog`);
		const headings = page.getByRole("heading", { level: 1 });
		await expect(headings.first()).toBeVisible();
	});

	test(`/${DEFAULT_LOCALE}/changelog renders`, async ({ page }) => {
		test.skip(...SKIP_OFF("changelog"));
		await page.goto(`/${DEFAULT_LOCALE}/changelog`);
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
	});

	test(`/${DEFAULT_LOCALE}/contact renders contact info`, async ({ page }) => {
		test.skip(...SKIP_OFF("contact"));
		await page.goto(`/${DEFAULT_LOCALE}/contact`);
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
		await expect(page.locator("a[href^='mailto:']").first()).toBeVisible();
	});
});

// ── Navigation interactions ─────────────────────────────────────────────

test.describe("navigation", () => {
	test("nav links are present and clickable", async ({ page }) => {
		await page.goto("/");
		const nav = page.locator("nav").first();
		await expect(nav).toBeVisible();
		const links = nav.getByRole("link");
		const count = await links.count();
		expect(count).toBeGreaterThan(0);
	});

	test("footer action buttons are named, non-submitting buttons", async ({
		page,
	}) => {
		// App footer actions (`appFooter.actions`) render as buttons; the kit
		// footer alone has none. Whatever the app adds must stay accessible.
		await page.goto("/");
		const buttons = page.locator("footer").first().locator("button");
		for (const button of await buttons.all()) {
			await expect(button).toHaveAttribute("type", "button");
			await expect(button).toHaveAccessibleName(/\S/);
		}
	});

	test("footer links are present", async ({ page }) => {
		await page.goto("/");
		const footer = page.locator("footer").first();
		await expect(footer).toBeVisible();
		const links = footer.getByRole("link");
		const count = await links.count();
		expect(count).toBeGreaterThan(0);
	});

	test("clicking nav pricing link navigates to /pricing", async ({ page }) => {
		test.skip(...SKIP_OFF("pricing"));
		await page.goto("/");
		const nav = page.locator("nav").first();
		const pricingLink = nav
			.getByRole("link", { name: /pricing|preise/i })
			.first();
		await expect(pricingLink).toBeVisible();
		await pricingLink.click();
		await page.waitForLoadState("domcontentloaded");
		await expect(page).toHaveURL(/\/pricing/);
	});

	test("locale switcher is hidden when only one locale is enabled", async ({
		page,
	}) => {
		test.skip(OTHER_LOCALES.length > 0, "multiple locales are enabled");
		await page.goto("/");
		await expect(
			page.getByRole("button", { name: /switch language/i }),
		).toHaveCount(0);
	});

	for (const locale of OTHER_LOCALES) {
		test(`locale switcher toggles to ${locale}`, async ({ page }) => {
			await page.goto("/");

			// The locale button has aria-label "Switch language" and shows the current locale
			const localeButton = page
				.getByRole("button", { name: /switch language/i })
				.first();
			await expect(localeButton).toBeVisible();
			await localeButton.click();

			// Dropdown opens with one radio item per enabled locale, the active
			// one checked — pick the target by its label
			await expect(
				page.getByRole("menuitemradio", { checked: true }),
			).toHaveCount(1);
			const item = page.getByRole("menuitemradio", {
				name: new RegExp(localeLabel(locale), "i"),
			});
			await expect(item).toBeVisible();
			await expect(item).toHaveAttribute("aria-checked", "false");
			await item.click();
			await page.waitForLoadState("domcontentloaded");
			await expect(page).toHaveURL(new RegExp(`/${locale}`));
		});
	}

	// Regression: the root layout sets <html lang> on the server only, so a
	// client-side switch kept announcing the previous language.
	for (const locale of OTHER_LOCALES) {
		test(`<html lang> follows a client-side switch to ${locale} and back`, async ({
			page,
		}) => {
			const html = page.locator("html");
			const switchTo = async (target: string) => {
				await page
					.getByRole("button", { name: /switch language|sprache wechseln/i })
					.first()
					.click();
				const name = new RegExp(localeLabel(target), "i");
				await page
					.getByRole("menuitem", { name })
					.or(page.getByRole("menuitemradio", { name }))
					.click();
			};

			await page.goto(`${localePrefix(DEFAULT_LOCALE)}/pricing`);
			await expect(html).toHaveAttribute("lang", DEFAULT_LOCALE);

			await switchTo(locale);
			await expect(page).toHaveURL(new RegExp(`/${locale}/pricing`));
			await expect(html).toHaveAttribute("lang", locale);

			await switchTo(DEFAULT_LOCALE);
			await expect(page).toHaveURL(
				new RegExp(`${localePrefix(DEFAULT_LOCALE)}/pricing$`),
			);
			await expect(html).toHaveAttribute("lang", DEFAULT_LOCALE);
		});
	}

	test("404 page renders for unknown route", async ({ page }) => {
		const res = await page.goto(`/${DEFAULT_LOCALE}/this-page-does-not-exist`);
		expect(res?.status()).toBe(404);
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
	});

	// Regression: in production a `loading.tsx` above a `[slug]` page started
	// the stream (status 200) before the page's `notFound()` ran.
	for (const path of [
		"/blog/this-post-does-not-exist",
		"/legal/this-document-does-not-exist",
	]) {
		test(`unknown slug ${path} answers 404`, async ({ page }) => {
			const res = await page.goto(`/${DEFAULT_LOCALE}${path}`);
			expect(res?.status()).toBe(404);
			await expect(
				page.getByRole("heading", { level: 1 }).first(),
			).toBeVisible();
		});
	}

	test("404 page logs no console errors", async ({ page }) => {
		const errors: string[] = [];
		page.on("console", (msg) => {
			// The browser reports the 404 document itself as a failed resource.
			if (msg.type() === "error" && !msg.text().includes("status of 404")) {
				errors.push(msg.text());
			}
		});
		page.on("pageerror", (err) => errors.push(err.message));

		const res = await page.goto(`/${DEFAULT_LOCALE}/this-page-does-not-exist`);
		expect(res?.status()).toBe(404);
		await page.waitForLoadState("networkidle");
		expect(errors).toEqual([]);
	});
});

// ── Responsive: mobile viewport ─────────────────────────────────────────

test.describe("responsive — mobile viewport", () => {
	test("home page renders on mobile without horizontal scroll", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto("/");
		await page.waitForLoadState("domcontentloaded");
		const scrollWidth = await page.evaluate(
			() => document.documentElement.scrollWidth,
		);
		const clientWidth = await page.evaluate(
			() => document.documentElement.clientWidth,
		);
		expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
	});

	for (const locale of OTHER_LOCALES) {
		test(`home page renders on mobile without horizontal scroll in ${locale}`, async ({
			page,
		}) => {
			await page.setViewportSize({ width: 375, height: 812 });
			await page.goto(`/${locale}`);
			await page.waitForLoadState("domcontentloaded");
			const { scrollWidth, clientWidth } = await page.evaluate(() => ({
				scrollWidth: document.documentElement.scrollWidth,
				clientWidth: document.documentElement.clientWidth,
			}));
			expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
		});
	}

	test("pricing page renders on mobile without horizontal scroll", async ({
		page,
	}) => {
		test.skip(...SKIP_OFF("pricing"));
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto(`/${DEFAULT_LOCALE}/pricing`);
		await page.waitForLoadState("domcontentloaded");
		const scrollWidth = await page.evaluate(
			() => document.documentElement.scrollWidth,
		);
		const clientWidth = await page.evaluate(
			() => document.documentElement.clientWidth,
		);
		expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
	});

	test("mobile nav menu toggles", async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto("/");
		await page.waitForLoadState("domcontentloaded");
		const nav = page.locator("nav").first();
		await expect(nav).toBeVisible();
	});
});

// ── Landing hero ────────────────────────────────────────────────────────

test.describe("landing hero", { tag: "@kit-demo" }, () => {
	for (const locale of LOCALES) {
		test(`${locale}: hero headline renders the highlight mark`, async ({
			page,
		}) => {
			await page.goto(`/${locale}`);
			const mark = page.locator("h1 mark");
			await expect(mark).toHaveCount(1);
			await expect(mark).toBeVisible();
			await expect(mark).not.toHaveText("");
		});
	}

	test("with reduced motion the hero has no running animations", async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("/", { waitUntil: "domcontentloaded" });
		// Measure the hero itself, not a streamed loading fallback.
		await page.locator("h1 mark").waitFor({ state: "attached" });
		const state = await page.evaluate(() => {
			// Effective opacity: computed opacity is not inherited, so multiply
			// it up the ancestor chain.
			let headlineOpacity = 1;
			for (
				let el: Element | null = document.querySelector("h1");
				el;
				el = el.parentElement
			) {
				headlineOpacity *= Number(getComputedStyle(el).opacity);
			}
			return {
				running: document
					.getAnimations()
					.filter((animation) => animation.playState === "running")
					.map((animation) => {
						const target =
							animation.effect instanceof KeyframeEffect
								? animation.effect.target
								: null;
						const name =
							animation instanceof CSSAnimation
								? animation.animationName
								: animation instanceof CSSTransition
									? animation.transitionProperty
									: animation.constructor.name;
						return `${name} on ${target?.tagName ?? "?"}.${String(target?.className ?? "").slice(0, 60)}`;
					}),
				headlineOpacity,
			};
		});
		expect(state).toEqual({ running: [], headlineOpacity: 1 });
	});
});

// ── Responsive: tablet viewport ─────────────────────────────────────────

test.describe("responsive — tablet viewport", () => {
	test("home page renders on tablet without horizontal scroll", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 768, height: 1024 });
		await page.goto("/");
		await page.waitForLoadState("domcontentloaded");
		const scrollWidth = await page.evaluate(
			() => document.documentElement.scrollWidth,
		);
		const clientWidth = await page.evaluate(
			() => document.documentElement.clientWidth,
		);
		expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
	});
});

// ── SEO endpoints ───────────────────────────────────────────────────────

test.describe("SEO endpoints", () => {
	test("/sitemap.xml returns XML", async ({ request }) => {
		const res = await request.get("/sitemap.xml");
		expect(res.status()).toBe(200);
		expect(res.headers()["content-type"]).toContain("xml");
	});

	test("/robots.txt returns text", async ({ request }) => {
		const res = await request.get("/robots.txt");
		expect(res.status()).toBe(200);
	});

	test("/manifest.webmanifest returns JSON", async ({ request }) => {
		const res = await request.get("/manifest.webmanifest");
		expect(res.status()).toBe(200);
		expect(res.headers()["content-type"]).toContain("json");
	});
});

// ── Metadata: generateMetadata works on all pages ───────────────────────

test.describe("page metadata", () => {
	for (const { path, name } of PAGES) {
		test(`${name} page has title and description meta`, async ({ request }) => {
			const res = await request.get(`/${DEFAULT_LOCALE}${path}`);
			expect(res.status()).toBeLessThan(400);
			const html = await res.text();
			expect(html).toMatch(/<title[^>]*>[^<]+<\/title>/i);
			expect(html).toMatch(/<meta\s+name="description"/i);
		});
	}
});

// ── SEO defaults: no app sitemap exclusions, no robots meta ─────────────

test.describe("SEO defaults", () => {
	const paths = [...PAGES.map(({ path }) => path), ...POST_PATHS];

	test("/sitemap.xml lists every kit page, legal page and post per locale", async ({
		request,
	}) => {
		const xml = await (await request.get("/sitemap.xml")).text();
		const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
			([, loc]) => new URL(loc ?? "").pathname,
		);
		for (const locale of LOCALES) {
			for (const path of paths) {
				expect(locs).toContain(`${localePrefix(locale)}${path}` || "/");
			}
		}
	});

	for (const path of paths) {
		test(`${path || "/"} sets no robots meta`, async ({ request }) => {
			const res = await request.get(`/${DEFAULT_LOCALE}${path}`);
			expect(res.status()).toBeLessThan(400);
			expect(await res.text()).not.toMatch(/<meta\s+name="robots"/i);
		});
	}
});

test.describe("canonical and hreflang", () => {
	const pages = [
		"",
		...[...PAGES.map(({ path }) => path), ...POST_PATHS].filter(Boolean),
	];

	for (const path of pages) {
		test(`${path || "/"} declares its canonical URL`, async ({ request }) => {
			const res = await request.get(`/${DEFAULT_LOCALE}${path}`);
			expect(res.status()).toBeLessThan(400);
			const html = await res.text();
			const canonical = html.match(/<link rel="canonical" href="([^"]+)"/i);
			expect(canonical?.[1]).toBeTruthy();
			expect(new URL(canonical?.[1] ?? "").pathname).toBe(path || "/");
		});

		test(`${path || "/"} lists hreflang alternates for every locale`, async ({
			request,
		}) => {
			test.skip(LOCALES.length < 2, "a single locale emits no alternates");
			const html = await (
				await request.get(`/${DEFAULT_LOCALE}${path}`)
			).text();
			for (const locale of [...LOCALES, "x-default"]) {
				expect(html).toMatch(
					new RegExp(`<link rel="alternate" hrefLang="${locale}"`, "i"),
				);
			}
		});
	}
});

// ── Audit regressions ───────────────────────────────────────────────────

test.describe("audit regressions", () => {
	test("pricing pages render no dead video demo buttons", async ({ page }) => {
		test.skip(...SKIP_OFF("pricing"));
		for (const path of LOCALES.map((l) => `${localePrefix(l)}/pricing`)) {
			await page.goto(path);
			await expect(page.locator("svg.lucide-play")).toHaveCount(0);
		}
	});
});

// ── Security headers + kit fingerprint ──────────────────────────────────

test.describe("security headers + kit fingerprint", () => {
	test("X-Framework + security headers on landing", async ({ request }) => {
		const res = await request.get(`/${DEFAULT_LOCALE}`);
		const h = res.headers();
		expect(h["x-framework"]).toMatch(/^Fuutu-Stack\//);
		expect(h["x-frame-options"]).toBe("DENY");
		expect(h["x-content-type-options"]).toBe("nosniff");
		expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
	});

	for (const locale of OTHER_LOCALES) {
		test(`security headers on /${locale}`, async ({ request }) => {
			const res = await request.get(`/${locale}`);
			const h = res.headers();
			expect(h["x-frame-options"]).toBe("DENY");
			expect(h["x-content-type-options"]).toBe("nosniff");
		});
	}
});

// ── Kit pages switched off in `appKitRoutes` ────────────────────────────
// Run only for a route the app switched off; in the kit's default config
// every route is on and these are skipped.

test.describe("switched-off kit pages", () => {
	for (const route of KIT_ROUTES) {
		test(`/${route} answers 404 and is absent from nav and sitemap`, async ({
			page,
			request,
		}) => {
			test.skip(isKitRouteEnabled(route), `${route} is switched on`);

			for (const locale of LOCALES) {
				const res = await request.get(`${localePrefix(locale)}/${route}`);
				expect(res.status(), `${locale} /${route}`).toBe(404);
			}

			for (const locale of LOCALES) {
				await page.goto(localePrefix(locale) || "/");
				await expect(page.locator(`a[href$="/${route}"]`)).toHaveCount(0);
			}

			const xml = await (await request.get("/sitemap.xml")).text();
			const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
				([, loc]) => new URL(loc ?? "").pathname,
			);
			expect(
				locs.filter((loc) => new RegExp(`/${route}(/|$)`).test(loc)),
			).toEqual([]);
		});
	}
});

// ── Share images ────────────────────────────────────────────────────────

test.describe("share images", () => {
	for (const { path, name } of PAGES) {
		test(`/${name} declares an og:image`, async ({ page }) => {
			await page.goto(path || "/");
			await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
		});
	}

	for (const path of POST_PATHS) {
		// The post's own share card, addressed without a locale prefix that
		// would redirect (QA B22: `<post>/og`, not `/en/…/opengraph-image`).
		test(`${path} uses its own share image route`, async ({ page }) => {
			await page.goto(path);
			await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
				"content",
				new RegExp(`${path}/og$`),
			);
		});
	}
});
