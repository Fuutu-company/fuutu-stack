import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard test: the organization redirects answer a real HTTP 307, and the
 * routes keep their skeleton.
 *
 * A `loading.tsx` is a Suspense boundary around the page of its folder and
 * every layout and page below it — not around the layout of its own
 * folder. Its fallback starts the stream with status 200, so a
 * `redirect()` that runs inside it can only inject
 * `<meta http-equiv="refresh" content="1;url=…">`: the browser waits a
 * second on a skeleton, and axe reports a critical `meta-refresh`
 * violation. Next 16: redirect before any Suspense boundary
 * (`node_modules/next/dist/docs/01-app/02-guides/streaming.md` → The HTTP
 * contract; `03-api-reference/03-file-conventions/loading.md` → `loading.js`
 * does not wrap the `layout.js` of the same segment).
 *
 * So a personal URL that redirects into an org (`redirectToOrgRoute` —
 * /crm always, /dashboard and /chat in forced mode, /choose-plan with org
 * billing) redirects from its own `layout.tsx`, and its `loading.tsx` sits
 * next to it — below the redirect, still prefetched for soft navigation.
 * No `loading.tsx` above: neither above these layouts nor above the
 * forced-mode gate (`requireOrg`, QA B4-3). The layout serves its own route
 * only and never reads the pathname (QA B01 / B4-3: no pathname checks in
 * shared layouts).
 */

const APP = join(import.meta.dirname, "../../../../apps/saas/src/app");

function files(name: string): string[] {
	return readdirSync(APP, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name === name)
		.map((entry) => join(entry.parentPath, entry.name));
}

/** `loading.tsx` files from `dir` up to the app root. */
function loadingFrom(dir: string): string[] {
	const found: string[] = [];
	for (let at = dir; at.startsWith(APP); at = dirname(at)) {
		const loading = join(at, "loading.tsx");
		if (existsSync(loading)) found.push(relative(APP, loading));
		if (at === APP) break;
	}
	return found;
}

/** Pages in the subfolders of `dir` — other routes a layout there wraps. */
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
// The forced-mode gate (`requireOrg`, QA B4-3), the org membership
// guard (`requireOrgMembership`: a removed member gets a 307 home with the
// notice, QA N11) and the org settings gate (`requireOrgSettingsGate`: a
// role that may not view a settings section gets a 307 to the org home).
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

	// In the page the redirect would run inside the route's own loading.tsx.
	it("no page redirects into an org — its route's layout does", () => {
		const pages = files("page.tsx").filter((page) => calls(page, REDIRECT));
		expect(
			pages.map((page) => relative(APP, page)),
			"Move the redirect into the route's own layout.tsx, above its loading.tsx.",
		).toEqual([]);
	});

	// A layout is not wrapped by the loading.tsx of its own folder — only by
	// those above it.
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
