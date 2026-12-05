import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Forced organizations mode: `requireOrg()` sends a user without an
 * organization to /organizations. Layouts are not re-rendered on soft
 * navigation, so the layout that redirects must not be shared with its
 * target — a redirect cached in the shared segment fires again on the
 * target itself: signing in looped on `/organizations?_rsc=` with an
 * empty page, and /settings → /dashboard skipped the gate (QA B4-3, the
 * same class as QA B01). The gate lives in `(app)/(org-required)`; the
 * organizations picker, the account settings (account deletion works
 * without an organization) and the system admin area (QA N6) stay
 * outside it.
 */
const APP = join(import.meta.dirname, "../../../../apps/saas/src/app");
const GROUP = join(APP, "(app)");
const GATED = join(GROUP, "(org-required)");

const callsRequireOrg = (layout: string) =>
	existsSync(layout) && /\brequireOrg\(\)/.test(readFileSync(layout, "utf8"));

function pagesUnder(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return pagesUnder(path);
		return entry.name === "page.tsx" ? [path] : [];
	});
}

/** Every layout from the page's own segment up to the (app) group. */
function layoutsAbove(page: string): string[] {
	const layouts: string[] = [];
	for (let dir = dirname(page); dir.startsWith(GROUP); dir = dirname(dir)) {
		layouts.push(join(dir, "layout.tsx"));
	}
	return layouts;
}

describe("the forced-organizations gate is not shared with its target", () => {
	it("the shared (app) layout does not call requireOrg", () => {
		expect(callsRequireOrg(join(GROUP, "layout.tsx"))).toBe(false);
	});

	it("the admin area has its own requireAdmin layout (QA N6)", () => {
		const layout = join(GROUP, "admin/layout.tsx");
		expect(existsSync(layout)).toBe(true);
		expect(readFileSync(layout, "utf8")).toMatch(/\brequireAdmin\(\)/);
	});

	it("the (org-required) layout calls requireOrg", () => {
		expect(callsRequireOrg(join(GATED, "layout.tsx"))).toBe(true);
	});

	// Forced mode sends the personal /dashboard and /chat into an org
	// (QA N4) from each route's own layout — above its loading.tsx, for a
	// real 307 (org-redirect-status-guard.test.ts). A layout shared with
	// other routes would keep its redirect cached and fire it again on its
	// target (QA B01 / B4-3): only the layout of exactly one route redirects.
	it("only a single route's own layout redirects into an org route", () => {
		const shared = readdirSync(APP, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile() && entry.name === "layout.tsx")
			.map((entry) => join(entry.parentPath, entry.name))
			.filter((layout) =>
				/\bredirectToOrgRoute\(/.test(readFileSync(layout, "utf8")),
			)
			.filter((layout) => {
				const dir = dirname(layout);
				const pages = pagesUnder(dir);
				const group = /^\(.*\)$/.test(basename(dir));
				return group || pages.join() !== join(dir, "page.tsx");
			});
		expect(shared.map((layout) => relative(APP, layout))).toEqual([]);
	});

	// Regression (c2c451e3): a user who deleted their only organization
	// must still reach account settings — and so account deletion. And a
	// system admin needs no customer organization to run the admin area
	// (QA N6) — its own layout runs requireAdmin.
	it.each(["organizations", "settings", "admin"])(
		"no layout above /%s calls requireOrg",
		(route) => {
			const pages = pagesUnder(join(GROUP, route));
			expect(pages.length).toBeGreaterThan(0);
			for (const page of pages) {
				const gated = layoutsAbove(page).filter(callsRequireOrg);
				expect(
					gated.map((layout) => relative(APP, layout)),
					`${relative(APP, page)} must stay reachable without an organization`,
				).toEqual([]);
			}
		},
	);
});
