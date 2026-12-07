import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Forced mode is org-only: personal landing, chat, `/crm` and `/choose-plan` redirect into an org,
 * each from the route's own layout (a real 307, never a shared layout).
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
