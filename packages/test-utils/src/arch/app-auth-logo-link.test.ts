import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Visitors on the auth pages are signed out, so the logo links to the marketing home, never a hard-coded host.
const AUTH_LAYOUT = join(
	import.meta.dirname,
	"../../../../apps/saas/src/app/auth/layout.tsx",
);

describe("auth layout logo link", () => {
	const source = readFileSync(AUTH_LAYOUT, "utf8");

	it("links to the marketing home page", () => {
		expect(source).toMatch(/getMarketingHomeUrl\(locale\)/);
		expect(source).not.toMatch(/href="\/"/);
	});
});
