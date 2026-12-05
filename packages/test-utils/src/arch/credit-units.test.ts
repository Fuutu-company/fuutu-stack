import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CREDIT_METERS, type CreditMeter } from "../../../credits/src/meters";

/**
 * Credit amounts are shown with a labelled, localised unit
 * (`credits.units.<unit>`, ICU), never as "454850 count".
 */

const TRANSLATIONS = join(import.meta.dirname, "../../../i18n/translations");
const UNITS: CreditMeter["unit"][] = ["count", "tokens", "mb", "seconds"];

const { formatCreditAmount } = await import(
	"../../../../apps/saas/src/modules/app/credits/credit-amount"
);

function unitsOf(locale: string): Record<string, string> {
	const credits = JSON.parse(
		readFileSync(join(TRANSLATIONS, locale, "saas/credits.json"), "utf8"),
	) as { credits?: { units?: Record<string, string> } };
	return credits.credits?.units ?? {};
}

const LOCALES = readdirSync(TRANSLATIONS, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name);

describe("credit units", () => {
	it.each(LOCALES)(
		"every meter unit has a label with the amount (%s)",
		(locale) => {
			const units = unitsOf(locale);
			for (const unit of new Set([
				...UNITS,
				...CREDIT_METERS.map((m) => m.unit),
			])) {
				expect(units[unit], `${locale}: credits.units.${unit}`).toMatch(
					/\{count, (number|plural)/,
				);
			}
		},
	);

	it("formats through the unit label, else the grouped number and raw unit", () => {
		const calls: [string, unknown][] = [];
		const t = Object.assign(
			(key: string, values?: Record<string, number>) => {
				calls.push([key, values]);
				return `label:${values?.count}`;
			},
			{ has: (key: string) => key === "units.tokens" },
		);
		expect(formatCreditAmount(t, "en", "tokens", 454850)).toBe("label:454850");
		expect(calls).toEqual([["units.tokens", { count: 454850 }]]);
		expect(formatCreditAmount(t, "en", "widgets", 1234)).toBe("1,234 widgets");
	});
});
