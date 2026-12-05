import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Forced organizations mode is org-only: the kit's personal landing
 * (`/dashboard` — sign-in, onboarding and the sidebar logo go there) and
 * the personal AI chat (`/chat`, billed to the user) redirect into an org
 * (QA N4); `/crm` always and `/choose-plan` with org billing do too. Each
 * redirect runs in the route's OWN layout — above the route's
 * `loading.tsx`, so it is a real 307 and soft navigation still shows the
 * skeleton at once. Never in a shared layout: a redirect cached there
 * fires again on its target (QA B01 / B4-3). The generic rules are
 * ../org-redirect-status-guard.test.ts and ../app-org-gate.test.ts.
 */
const GATED = join(
	import.meta.dirname,
	"../../../../../apps/saas/src/app/(app)/(org-required)",
);
const read = (file: string) => readFileSync(join(GATED, file), "utf8");

describe("the kit's personal routes redirect into an org from their own layout", () => {
	it.each([
		["dashboard", /organizationsMode === "forced"/, '"dashboard"'],
		["chat", /organizationsMode === "forced"/, '"chat"'],
		["crm", /features\.crm/, '"crm"'],
		[
			"choose-plan",
			/billingAttachedTo === "organization"/,
			'"settings/billing"',
		],
	])("/%s", (route, condition, segment) => {
		const layout = read(`${route}/layout.tsx`);
		expect(layout).toMatch(condition);
		expect(layout).toContain(`redirectToOrgRoute(${segment}`);
		expect(read(`${route}/page.tsx`)).not.toMatch(/\bredirectToOrgRoute\(/);
		expect(existsSync(join(GATED, route, "loading.tsx"))).toBe(true);
	});
});
