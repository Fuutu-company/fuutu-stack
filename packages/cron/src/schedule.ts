/**
 * Minimal 5-field cron matching: wildcards, steps, ranges, lists. Server-local
 * time, wall-clock across DST. No named months/weekdays, no `?`/`L`/`W`/`#`.
 */

import { createLogger } from "@fuutu/logs";

const log = createLogger({ scope: "cron" });

export interface ParsedCron {
	minute: ReadonlySet<number>;
	hour: ReadonlySet<number>;
	dayOfMonth: ReadonlySet<number>;
	/** For the dom/dow OR rule. */
	dayOfMonthAny: boolean;
	month: ReadonlySet<number>;
	dayOfWeek: ReadonlySet<number>;
	dayOfWeekAny: boolean;
}

interface FieldRange {
	min: number;
	max: number;
	/** Day-of-week 7 → 0. */
	normalizeMaxTo?: number;
}

/** Rejects "5abc", "-2" and empty tokens, unlike `Number.parseInt`. */
const toInt = (token: string | undefined): number =>
	token !== undefined && /^\d+$/.test(token)
		? Number.parseInt(token, 10)
		: Number.NaN;

function parseField(
	expr: string,
	{ min, max, normalizeMaxTo }: FieldRange,
): { values: Set<number>; any: boolean } {
	const values = new Set<number>();
	let any = false;

	for (const part of expr.split(",")) {
		if (part === "") {
			throw new Error(`Empty item in cron field "${expr}"`);
		}
		const segments = part.split("/");
		if (segments.length > 2) {
			throw new Error(`Invalid step in cron field "${expr}"`);
		}
		const [rangePart, stepPart] = segments;
		const step = stepPart === undefined ? 1 : toInt(stepPart);
		if (!Number.isInteger(step) || step < 1) {
			throw new Error(`Invalid step in cron field "${expr}"`);
		}

		let lo = min;
		let hi = max;
		if (rangePart === "*") {
			any = step === 1;
		} else if (rangePart?.includes("-")) {
			const bounds = rangePart.split("-");
			// "1-2-3" must not silently drop the third segment.
			lo = bounds.length === 2 ? toInt(bounds[0]) : Number.NaN;
			hi = bounds.length === 2 ? toInt(bounds[1]) : Number.NaN;
		} else {
			lo = toInt(rangePart);
			hi = stepPart === undefined ? lo : max;
		}

		if (
			!Number.isInteger(lo) ||
			!Number.isInteger(hi) ||
			lo < min ||
			hi > max ||
			lo > hi
		) {
			throw new Error(`Invalid cron field "${expr}"`);
		}
		for (let v = lo; v <= hi; v += step) {
			values.add(v === normalizeMaxTo ? min : v);
		}
	}

	return { values, any };
}

/** Throws on malformed input; `isJobDue` is the lenient (fail-open) caller. */
export function parseCronExpression(expression: string): ParsedCron {
	const fields = expression.trim().split(/\s+/);
	if (fields.length !== 5) {
		throw new Error(
			`Cron expression must have 5 fields, got ${fields.length}: "${expression}"`,
		);
	}
	const minute = parseField(fields[0] ?? "", { min: 0, max: 59 });
	const hour = parseField(fields[1] ?? "", { min: 0, max: 23 });
	const dayOfMonth = parseField(fields[2] ?? "", { min: 1, max: 31 });
	const month = parseField(fields[3] ?? "", { min: 1, max: 12 });
	const dayOfWeek = parseField(fields[4] ?? "", {
		min: 0,
		max: 7,
		normalizeMaxTo: 7,
	});
	return {
		minute: minute.values,
		hour: hour.values,
		dayOfMonth: dayOfMonth.values,
		dayOfMonthAny: dayOfMonth.any,
		month: month.values,
		dayOfWeek: dayOfWeek.values,
		dayOfWeekAny: dayOfWeek.any,
	};
}

/** Standard cron: with both dom and dow restricted, either one matching is enough. */
export function cronMatches(parsed: ParsedCron, date: Date): boolean {
	if (!parsed.minute.has(date.getMinutes())) return false;
	if (!parsed.hour.has(date.getHours())) return false;
	if (!parsed.month.has(date.getMonth() + 1)) return false;

	const domMatches = parsed.dayOfMonth.has(date.getDate());
	const dowMatches = parsed.dayOfWeek.has(date.getDay());
	if (parsed.dayOfMonthAny && parsed.dayOfWeekAny) return true;
	if (parsed.dayOfMonthAny) return dowMatches;
	if (parsed.dayOfWeekAny) return domMatches;
	return domMatches || dowMatches;
}

const MINUTE_MS = 60_000;
/** ~400 days covers every schedule sparser than yearly. */
const MAX_LOOKBACK_MS = 400 * 24 * 60 * MINUTE_MS;

/** Dedup: an impossible schedule would otherwise warn on every trigger. */
const warnedNeverDueSchedules = new Set<string>();

/** Latest matching minute ≤ `now`, or null within the lookback. */
export function previousScheduledRun(
	expression: string,
	now: Date,
): Date | null {
	const parsed = parseCronExpression(expression);
	const start = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
	for (let t = start; t >= start - MAX_LOOKBACK_MS; t -= MINUTE_MS) {
		if (cronMatches(parsed, new Date(t))) {
			return new Date(t);
		}
	}
	return null;
}

/**
 * Never-run jobs are due. Unparseable schedules fail open (runs every trigger;
 * the runner logs them at startup); impossible ones (e.g. `0 0 31 2 *`) fail
 * closed with a warning. At most once per trigger, no catch-up.
 */
export function isJobDue(
	schedule: string,
	lastRunAt: Date | null | undefined,
	now: Date = new Date(),
): boolean {
	if (!lastRunAt) return true;
	try {
		const previous = previousScheduledRun(schedule, now);
		if (!previous) {
			if (!warnedNeverDueSchedules.has(schedule)) {
				warnedNeverDueSchedules.add(schedule);
				log.warn(
					"schedule matches no slot in the lookback window — job will never run",
					{ schedule },
				);
			}
			return false;
		}
		return previous.getTime() > lastRunAt.getTime();
	} catch {
		return true;
	}
}
