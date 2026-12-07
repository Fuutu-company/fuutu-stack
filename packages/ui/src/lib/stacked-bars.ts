export interface StackedSegment<K extends string> {
	key: K;
	value: number;
	/** Percent of the tallest bar. */
	pct: number;
}

export interface StackedBar<K extends string> {
	total: number;
	/** Percent of the tallest bar. */
	pct: number;
	segments: StackedSegment<K>[];
}

export interface StackedBars<K extends string> {
	bars: StackedBar<K>[];
	max: number;
	total: number;
	/** First on ties; -1 without events. */
	peakIndex: number;
}

export function buildStackedBars<K extends string>(
	rows: readonly Record<K, number>[],
	keys: readonly K[],
): StackedBars<K> {
	const totals = rows.map((row) => keys.reduce((sum, k) => sum + row[k], 0));
	const max = totals.reduce((m, t) => Math.max(m, t), 0);
	const pctOf = (n: number) => (max === 0 ? 0 : (n / max) * 100);

	const bars = rows.map((row, i) => ({
		total: totals[i] ?? 0,
		pct: pctOf(totals[i] ?? 0),
		segments: keys
			.filter((k) => row[k] > 0)
			.map((k) => ({ key: k, value: row[k], pct: pctOf(row[k]) })),
	}));

	return {
		bars,
		max,
		total: totals.reduce((sum, t) => sum + t, 0),
		peakIndex: max === 0 ? -1 : totals.indexOf(max),
	};
}
