import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config } from "@fuutu/config";
import { getAllLocales } from "@fuutu/i18n/locale-utils";
import type { Locale } from "@fuutu/i18n/types";
import { paymentsConfig } from "@fuutu/payments/config";
import { featureOff, routeOff } from "./features";
import { expect, test } from "./fixtures";

/**
 * The breadcrumb in the app header names the page, so app pages carry no
 * big title: one visually hidden h1 (screen readers, document outline)
 * and, where the page has them, its actions in a compact row. The
 * dashboard greeting and the /design intro keep a visible h1.
 */
const COMPACT_ROUTES = [
	"/chat",
	"/organizations/acme/chat",
	"/organizations/acme/crm",
	"/settings?tab=profile",
	"/settings?tab=security",
	"/settings?tab=sessions",
	"/settings?tab=credits",
	"/settings?tab=danger",
	"/settings/api-keys",
	"/settings/credits",
	// Personal billing exists only while billing is attached to users; the
	// org invoice list below covers the org-attached default.
	...(paymentsConfig.billingAttachedTo === "user" ? ["/settings/billing"] : []),
	"/organizations",
	"/organizations/acme/settings/general",
	"/organizations/acme/settings/members",
	"/organizations/acme/settings/billing",
	"/organizations/acme/settings/credits",
	"/organizations/acme/settings/api-keys",
	"/organizations/acme/settings/webhooks",
	"/organizations/acme/settings/audit-log",
	"/organizations/acme/settings/danger",
	"/organizations/acme/invoices",
	"/admin/users",
	"/admin/organizations",
	"/admin/audit-logs",
	"/admin/system",
	"/choose-plan",
];

const VISIBLE_ROUTES = [
	"/dashboard",
	...(config.features.designSystem ? ["/design"] : []),
];

/** sr-only collapses the box to 1×1 and clips it. */
const isVisuallyHidden = (el: Element) => {
	const box = el.getBoundingClientRect();
	return box.width <= 1 && box.height <= 1;
};

test.describe("page titles", () => {
	for (const route of COMPACT_ROUTES) {
		test(`${route} has exactly one h1, visually hidden`, async ({ page }) => {
			test.skip(...routeOff(route));
			await page.goto(route);
			const h1 = page.getByRole("main").getByRole("heading", { level: 1 });
			await expect(h1).toHaveCount(1, { timeout: 10_000 });
			await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
			await expect(h1).not.toHaveText("");
			expect(await h1.evaluate(isVisuallyHidden)).toBe(true);
			await expect(page.locator("[data-slot='page-header']")).toHaveCount(1);
			await expect(
				page.locator("[data-slot='page-header'][data-variant='compact']"),
			).toHaveCount(1);
		});
	}

	for (const route of VISIBLE_ROUTES) {
		test(`${route} keeps one visible h1`, async ({ page }) => {
			await page.goto(route);
			const h1 = page.getByRole("main").getByRole("heading", { level: 1 });
			await expect(h1).toHaveCount(1, { timeout: 10_000 });
			await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
			expect(await h1.evaluate(isVisuallyHidden)).toBe(false);
		});
	}

	test("CRM keeps its New contact action in the compact row", async ({
		page,
	}) => {
		test.skip(...featureOff("crm"));
		await page.goto("/organizations/acme/crm");
		const header = page.locator(
			"[data-slot='page-header'][data-variant='compact']",
		);
		await expect(
			header
				.locator("[data-slot='page-header-actions']")
				.getByRole("button", { name: /new contact/i }),
		).toBeVisible({ timeout: 10_000 });
		// Right-aligned: the action ends at the content column's right edge.
		const [actionsRight, columnRight] = await header.evaluate((el) => {
			const actions = el.querySelector("[data-slot='page-header-actions']");
			return [
				actions?.getBoundingClientRect().right ?? 0,
				el.getBoundingClientRect().right,
			];
		});
		expect(Math.abs(columnRight - actionsRight)).toBeLessThanOrEqual(1);
	});
});

/** The 404 page's title in `locale`, as the root title template renders it. */
function notFoundTitle(locale: Locale): string {
	const messages = JSON.parse(
		readFileSync(
			resolve(
				__dirname,
				`../../../packages/i18n/translations/${locale}/common/common.json`,
			),
			"utf-8",
		),
	) as { common: { notFound: { title: string } } };
	return `${messages.common.notFound.title} — ${config.app.name}`;
}

// Regression (QA B25): a 404 thrown inside the app layout (an org the user
// cannot see) kept the app's default title instead of the 404 page's.
test.describe("404 page title", () => {
	const ROUTES = [
		"/organizations/no-such-org/dashboard",
		"/this-page-does-not-exist",
	];
	// Every locale the app enables (`i18nConfig.locales`) — a locale it
	// does not route falls back to the default language.
	for (const locale of getAllLocales()) {
		for (const route of ROUTES) {
			test(`${route} is titled as not found (${locale})`, async ({
				page,
				context,
				baseURL,
			}) => {
				test.skip(
					route.startsWith("/organizations") &&
						config.features.organizationsMode === "off",
					"Organizations are off",
				);
				await context.addCookies([
					{ name: "NEXT_LOCALE", value: locale, url: baseURL },
				]);
				const response = await page.goto(route);
				expect(response?.status()).toBe(404);
				await expect(page).toHaveTitle(notFoundTitle(locale));
			});
		}
	}
});
