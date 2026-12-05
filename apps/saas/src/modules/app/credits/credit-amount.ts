/** A next-intl translator scoped to `credits` (`useTranslations("credits")`). */
interface CreditsTranslator {
	(key: string, values?: Record<string, number>): string;
	has(key: string): boolean;
}

/**
 * A credit amount with its meter unit, localised: `credits.units.<unit>`
 * (ICU — plural and number grouping, e.g. "454,850 tokens"); an app meter
 * with a unit the translations lack falls back to the grouped number plus
 * the raw unit.
 */
export function formatCreditAmount(
	t: CreditsTranslator,
	locale: string,
	unit: string,
	count: number,
): string {
	const key = `units.${unit}`;
	if (t.has(key)) return t(key, { count });
	return `${new Intl.NumberFormat(locale).format(count)} ${unit}`;
}
