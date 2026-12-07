import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Forced mode: the redirecting layout must not be shared with its target, or the redirect cached on
 * soft navigation fires again on the target. The picker, account settings and admin area stay outside.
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

	it("the admin area has its own requireAdmin layout", () => {
		const layout = join(GROUP, "admin/layout.tsx");
		expect(existsSync(layout)).toBe(true);
		expect(readFileSync(layout, "utf8")).toMatch(/\brequireAdmin\(\)/);
	});

	it("the (org-required) layout calls requireOrg", () => {
		expect(callsRequireOrg(join(GATED, "layout.tsx"))).toBe(true);
	});

	// Only the layout of exactly one route redirects, above its loading.tsx (a real 307).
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

	// Account deletion must work without an org; the admin area runs its own requireAdmin.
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
