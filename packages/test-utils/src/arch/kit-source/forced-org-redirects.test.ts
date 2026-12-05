import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Forced organizations mode is org-only: the kit's personal landing
 * (`/dashboard` — sign-in, onboarding and the sidebar logo go there) and
 * the personal AI chat (`/chat`, billed to the user) redirect into an org
 * (QA N4). The redirect runs in the PAGE: a layout is not re-rendered on
 * soft navigation, so a redirect cached in a shared layout fires again on
 * its target (QA B01 / B4-3). The layout side is ../app-org-gate.test.ts.
 */
const GATED = join(
	import.meta.dirname,
	"../../../../../apps/saas/src/app/(app)/(org-required)",
);
const read = (page: string) => readFileSync(join(GATED, page), "utf8");

describe("forced organizations mode: personal pages redirect into an org", () => {
	it.each([
		["dashboard/page.tsx", "dashboard"],
		["chat/page.tsx", "chat"],
	])("%s redirects to the org's %s in forced mode", (page, segment) => {
		const source = read(page);
		expect(source).toMatch(/organizationsMode === "forced"/);
		expect(source).toMatch(new RegExp(`redirectToOrgRoute\\(\\s*"${segment}"`));
	});
});
