import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every org page checks the membership itself: on a soft navigation the shared `[slug]` layout stays
 * cached and does not run again. Layouts below `[slug]` stay plain wrappers (a guard there would run
 * inside `[slug]/loading.tsx`, a meta refresh instead of a 307).
 */

const ORG = join(
	import.meta.dirname,
	"../../../../apps/saas/src/app/(app)/organizations/[slug]",
);

function filesNamed(names: string[]): string[] {
	return readdirSync(ORG, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && names.includes(entry.name))
		.map((entry) => join(entry.parentPath, entry.name));
}

/** The source without comments — a guard named in a comment does not count. */
const code = (file: string) =>
	readFileSync(file, "utf8")
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/(^|[^:])\/\/.*$/gm, "$1");

const named = (files: string[]) =>
	files.map((file) => [relative(dirname(ORG), file), file]);

const pages = filesNamed(["page.tsx"]);
const wrappers = filesNamed([
	"layout.tsx",
	"template.tsx",
	"default.tsx",
]).filter((file) => file !== join(ORG, "layout.tsx"));

describe("every org page checks the membership on its own render", () => {
	it("finds the org pages", () => {
		expect(pages.length).toBeGreaterThan(5);
	});

	it.each(named(pages))(
		"%s calls requireOrgMembership(slug)",
		(_name, page) => {
			expect(
				/\bawait\s+requireOrgMembership\(\s*slug\s*\)/.test(code(page)),
				"Call `await requireOrgMembership(slug)` in the page: the [slug] layout does not run again on a soft navigation.",
			).toBe(true);
		},
	);

	it.each(named(wrappers))(
		"%s is a plain wrapper (not async, no params)",
		(_name, file) => {
			const source = code(file);
			expect(/\basync\b/.test(source), "async").toBe(false);
			expect(/\bparams\b/.test(source), "reads params").toBe(false);
		},
	);
});
