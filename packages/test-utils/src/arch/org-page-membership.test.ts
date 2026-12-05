import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard test (QA N10): every org page checks the membership itself.
 *
 * The `[slug]` layout's `requireOrgMembership` is shared by all org pages.
 * On a soft navigation between them Next renders only the segments that
 * change — the layout stays cached on the client and does not run again —
 * so a member removed while inside the org kept getting org pages (RSC 200)
 * until a reload. A page always renders for its own navigation, so each
 * org page calls `requireOrgMembership(slug)`: a removed member is sent
 * home with the notice (`/dashboard?error=org-access-lost`), a stranger
 * gets the 404.
 *
 * Exempt: pages that only redirect to another org page (that page checks).
 */

const ORG = join(
	import.meta.dirname,
	"../../../../apps/saas/src/app/(app)/organizations/[slug]",
);

const pages = readdirSync(ORG, { recursive: true, withFileTypes: true })
	.filter((entry) => entry.isFile() && entry.name === "page.tsx")
	.map((entry) => join(entry.parentPath, entry.name));

const source = (file: string) => readFileSync(file, "utf8");

/** A page whose whole body is a redirect to another route. */
function onlyRedirects(file: string): boolean {
	const body = source(file);
	return /\bredirect\(/.test(body) && !/return\s*\(?\s*</.test(body);
}

const rendering = pages.filter((page) => !onlyRedirects(page));

describe("every org page checks the membership on its own render (QA N10)", () => {
	it("finds the org pages", () => {
		expect(rendering.length).toBeGreaterThan(5);
	});

	it.each(rendering.map((page) => [relative(dirname(ORG), page), page]))(
		"%s calls requireOrgMembership(slug)",
		(_name, page) => {
			expect(
				/\brequireOrgMembership\(\s*slug\s*\)/.test(source(page)),
				"Call `await requireOrgMembership(slug)` in the page: the [slug] layout does not run again on a soft navigation.",
			).toBe(true);
		},
	);
});
