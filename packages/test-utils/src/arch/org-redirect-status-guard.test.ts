import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard test: the organization redirects answer a real HTTP 307.
 *
 * A `loading.tsx` is a Suspense boundary around the page of its folder and
 * every layout and page below it. Its fallback starts the stream with
 * status 200, so a `redirect()` that runs inside it can only inject
 * `<meta http-equiv="refresh" content="1;url=…">`: the browser waits a
 * second on a skeleton, and axe reports a critical `meta-refresh`
 * violation. Next 16: redirect before any Suspense boundary
 * (`node_modules/next/dist/docs/01-app/02-guides/streaming.md` → The HTTP
 * contract).
 *
 * Covered: the pages that send a personal URL into an org
 * (`redirectToOrgRoute` — /crm always, /dashboard and /chat in forced mode,
 * QA N4) and the layout of the forced-mode gate (`requireOrg`, QA B4-3).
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

const calls = (file: string, pattern: RegExp) =>
	pattern.test(readFileSync(file, "utf8"));

const redirectPages = files("page.tsx").filter((page) =>
	calls(page, /\bredirectToOrgRoute\(/),
);
const gateLayouts = files("layout.tsx").filter((layout) =>
	calls(layout, /\brequireOrg\(\)/),
);

describe("organization redirects answer 307 (no loading.tsx around them)", () => {
	it("finds the redirecting pages and the gate layout", () => {
		expect(redirectPages.length).toBeGreaterThan(0);
		expect(gateLayouts.length).toBeGreaterThan(0);
	});

	// A page is wrapped by the loading.tsx of its own folder and above.
	it.each(redirectPages.map((page) => [relative(APP, page), page]))(
		"%s",
		(_name, page) => {
			expect(
				loadingFrom(dirname(page)),
				"These loading.tsx files stream a 200 before the redirect runs — remove them and suspend below the redirect instead.",
			).toEqual([]);
		},
	);

	// A layout is not wrapped by the loading.tsx of its own folder — only by
	// those above it.
	it.each(gateLayouts.map((layout) => [relative(APP, layout), layout]))(
		"%s",
		(_name, layout) => {
			expect(
				loadingFrom(dirname(dirname(layout))),
				"These loading.tsx files stream a 200 before the gate's redirect runs.",
			).toEqual([]);
		},
	);
});
