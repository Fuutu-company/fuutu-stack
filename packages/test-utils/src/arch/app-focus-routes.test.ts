import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Sidebar and headers must ask the same helper, or one of them drifts.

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
