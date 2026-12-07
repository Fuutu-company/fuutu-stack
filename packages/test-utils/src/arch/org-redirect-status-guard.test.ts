import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Org redirects answer a real HTTP 307. A `loading.tsx` fallback starts the stream with 200, so a
 * `redirect()` inside it becomes a meta refresh (axe `meta-refresh`). Since loading.tsx does not wrap
 * the layout of its own folder, the redirect runs in the route's `layout.tsx` with its loading.tsx next to it.
 */

const APP = join(import.meta.dirname, "../../../../apps/saas/src/app");

function files(name: string): string[] {
	return readdirSync(APP, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name === name)
		.map((entry) => join(entry.parentPath, entry.name));
}

function loadingFrom(dir: string): string[] {
	const found: string[] = [];
	for (let at = dir; at.startsWith(APP); at = dirname(at)) {
		const loading = join(at, "loading.tsx");
		if (existsSync(loading)) found.push(relative(APP, loading));
		if (at === APP) break;
	}
	return found;
}

function nestedPages(dir: string): string[] {
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter(
			(entry) =>
				entry.isFile() && entry.name === "page.tsx" && entry.parentPath !== dir,
		)
		.map((entry) => relative(APP, join(entry.parentPath, entry.name)));
}

const calls = (file: string, pattern: RegExp) =>
	pattern.test(readFileSync(file, "utf8"));

const REDIRECT = /\bredirectToOrgRoute\(/;
const redirectLayouts = files("layout.tsx").filter((file) =>
	calls(file, REDIRECT),
);
// Gates that answer a real 307: forced mode, a removed member and a settings section the role may not view.
const gateLayouts = files("layout.tsx").filter((layout) =>
	calls(
		layout,
		/\brequireOrg\(\)|\brequireOrgMembership\(|\brequireOrgSettingsGate\(/,
	),
);
const routes = (list: string[]) =>
	list.map((file) => [relative(APP, file), file]);

describe("organization redirects answer 307 and keep the route's skeleton", () => {
	it("finds the redirecting route layouts and the gate layout", () => {
		expect(redirectLayouts.length).toBeGreaterThan(0);
		expect(gateLayouts.length).toBeGreaterThan(0);
		expect(
			gateLayouts.some((layout) => calls(layout, /\brequireOrgSettingsGate\(/)),
			"the org settings gate runs in a layout above every loading.tsx",
		).toBe(true);
	});

	it("no page redirects into an org — its route's layout does", () => {
		const pages = files("page.tsx").filter((page) => calls(page, REDIRECT));
		expect(
			pages.map((page) => relative(APP, page)),
			"Move the redirect into the route's own layout.tsx, above its loading.tsx.",
		).toEqual([]);
	});

	// A layout is wrapped only by the loading.tsx files above its own folder.
	it.each([...routes(redirectLayouts), ...routes(gateLayouts)])(
		"no loading.tsx above %s",
		(_name, layout) => {
			expect(
				loadingFrom(dirname(dirname(layout))),
				"These loading.tsx files stream a 200 before the redirect runs.",
			).toEqual([]);
		},
	);

	it.each(routes(redirectLayouts))(
		"%s keeps its skeleton below the redirect",
		(_name, layout) => {
			expect(existsSync(join(dirname(layout), "loading.tsx"))).toBe(true);
		},
	);

	it.each(routes(redirectLayouts))(
		"%s serves its own route only and never reads the pathname",
		(_name, layout) => {
			const dir = dirname(layout);
			expect(basename(dir), "not a route group").not.toMatch(/^\(.*\)$/);
			expect(existsSync(join(dir, "page.tsx"))).toBe(true);
			expect(nestedPages(dir)).toEqual([]);
			expect(calls(layout, /x-pathname|usePathname|getPathname/)).toBe(false);
		},
	);
});
