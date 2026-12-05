import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The kit's own app routes: in forced organizations mode every page needs
 * an organization except the organizations picker, the account settings
 * and the system admin area (QA N6: an operator belongs to no customer
 * org), so every other kit page sits in `(app)/(org-required)`, whose
 * layout runs `requireOrg()` (QA B4-3; the structure itself is checked in
 * ../app-org-gate.test.ts).
 */
const GROUP = join(
	import.meta.dirname,
	"../../../../../apps/saas/src/app/(app)",
);
const GATED = join(GROUP, "(org-required)");

function pagesUnder(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return pagesUnder(path);
		return entry.name === "page.tsx" ? [path] : [];
	});
}

describe("kit routes behind the forced-organizations gate", () => {
	it("leaves only /admin, /organizations and /settings outside (org-required)", () => {
		const outside = pagesUnder(GROUP)
			.filter((page) => !page.startsWith(`${GATED}${sep}`))
			.map((page) => relative(GROUP, page).split(sep)[0]);
		expect([...new Set(outside)].sort()).toEqual([
			"admin",
			"organizations",
			"settings",
		]);
	});

	it("gates the post-sign-in landing", () => {
		expect(existsSync(join(GATED, "dashboard/page.tsx"))).toBe(true);
	});
});
