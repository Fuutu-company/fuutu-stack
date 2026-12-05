import { describe, expect, it } from "vitest";
import de from "../../translations/de/saas/credits.json";
import en from "../../translations/en/saas/credits.json";

/**
 * Regression (QA rerun): the credits summary read "aus 1 Paketen" — the
 * package count was a plain placeholder. It is an ICU plural in every
 * locale, so one package reads "1 package" / "1 Paket".
 */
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
