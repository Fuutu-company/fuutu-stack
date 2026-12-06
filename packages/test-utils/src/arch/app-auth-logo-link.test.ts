import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The logo on the SaaS auth pages links to the marketing home page: visitors
 * there are signed out, so the app's `/` would only bounce them back to
 * sign-in. The URL comes from `NEXT_PUBLIC_MARKETING_URL` via
 * `getMarketingHomeUrl` — never a hard-coded host or port.
 */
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
