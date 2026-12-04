import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Focused routes (onboarding) render the app shell without navigation:
 * no sidebar, no sidebar trigger, a sign-out in both top bars. Both the
 * sidebar and the headers must ask the same helper, or one of them drifts.
 */

const { isFocusedRoute } = await import(
	"../../../../apps/saas/src/modules/app/components/focus-routes"
);

const COMPONENTS = join(
	import.meta.dirname,
	"../../../../apps/saas/src/modules/app/components",
);

describe("isFocusedRoute", () => {
	it("matches onboarding and its sub-paths", () => {
		expect(isFocusedRoute("/onboarding")).toBe(true);
		expect(isFocusedRoute("/onboarding/organization")).toBe(true);
	});

	it("leaves every other app route alone", () => {
		for (const path of [
			"/dashboard",
			"/organizations",
			"/organizations/acme/dashboard",
			"/settings/general",
			"/onboarding-tips",
			"/",
		]) {
			expect(isFocusedRoute(path)).toBe(false);
		}
	});

	it("is used by the sidebar and both headers", () => {
		for (const file of ["sidebar.tsx", "app-header.tsx", "mobile-header.tsx"]) {
			expect(readFileSync(join(COMPONENTS, file), "utf8")).toMatch(
				/isFocusedRoute\(/,
			);
		}
	});
});
