/** Calendar days as `<input type="date">` holds them: local `yyyy-mm-dd`. */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function toDayInput(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dayInputFromToday(
	days: number,
	now: Date = new Date(),
): string {
	return toDayInput(
		new Date(now.getFullYear(), now.getMonth(), now.getDate() + days),
	);
}

/** False while either is incomplete, so a half-typed field never shows an error. */
export function isDayBefore(day: string, other: string): boolean {
	return DAY.test(day) && DAY.test(other) && day < other;
}
