import { describe, expect, it } from "vitest";
import de from "../../translations/de/saas/credits.json";
import en from "../../translations/en/saas/credits.json";

// Regression: the package count must be an ICU plural in every locale ("1 package").
describe("credits package count", () => {
	it.each([
		["en", en],
		["de", de],
	])("%s: the summary's package count is an ICU plural", (_locale, bundle) => {
		const message = (bundle as { credits?: { packages?: string } }).credits
			?.packages;
		expect(message).toMatch(/\{count, plural,.*one \{.*\}.*other \{.*\}/);
	});
});
