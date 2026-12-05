/**
 * Calendar days as a date field (`<input type="date">`) holds them:
 * `yyyy-mm-dd` in the viewer's local time zone. Browser-safe.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `date` as the local `yyyy-mm-dd` a date field shows. */
export function toDayInput(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The local day `days` days after today (`0` = today), e.g. for a field's `min`. */
export function dayInputFromToday(
	days: number,
	now: Date = new Date(),
): string {
	return toDayInput(
		new Date(now.getFullYear(), now.getMonth(), now.getDate() + days),
	);
}

/**
 * Whether `day` comes before `other` — false while either is empty or not
 * a full `yyyy-mm-dd`, so a half-typed field never shows an error.
 */
export function isDayBefore(day: string, other: string): boolean {
	return DAY.test(day) && DAY.test(other) && day < other;
}
