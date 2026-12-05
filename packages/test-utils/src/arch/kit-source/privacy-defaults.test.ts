import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The kit ships privacy-first defaults (review D3/D4). The values live in
 * app-editable config objects, so the check reads the kit's own source —
 * an app that opts in (shares the hint, shows IPs) stays green.
 */

const REPO_ROOT = join(import.meta.dirname, "../../../../../");
const read = (...p: string[]) => readFileSync(join(REPO_ROOT, ...p), "utf8");

describe("kit privacy defaults", () => {
	it("keeps the signed-in hint host-only (sharing is opt-in)", () => {
		expect(read("packages/auth/src/config.ts")).toMatch(
			/signedInHint: \{[^}]*cookieDomain: "host-only"/s,
		);
	});

	it("hides IP and user agent from org admins and scrubs PII after 90 days", () => {
		const source = read("packages/logs/src/audit-config.ts");
		expect(source).toMatch(
			/org: \{ showIp: false, showUserAgent: false, showMemberSessions: true \}/,
		);
		expect(source).toMatch(/piiDays: 90,/);
	});
});
