import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A flex item defaults to `min-width: auto`: without `min-w-0` wide tables overflow the page.
const LAYOUT = join(
	import.meta.dirname,
	"../../../../../apps/saas/src/modules/app/layouts/dashboard-layout.tsx",
);

describe("app shell content column", () => {
	it("SidebarInset can shrink below its content width (min-w-0)", () => {
		const source = readFileSync(LAYOUT, "utf8");
		expect(source).toMatch(/<SidebarInset[^>]*className="[^"]*\bmin-w-0\b/);
	});
});
