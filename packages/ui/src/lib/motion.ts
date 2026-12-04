/**
 * Motion helpers shared by the animated @fuutu/ui components. Durations come
 * from the CSS tokens in `styles/motion.css`, so reduced motion and the
 * `[data-motion="off"]` switch reach JS-driven animation too.
 */

/** Exponential ease-out: fast start, long calm settle. */
export function easeOutExpo(t: number): number {
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	return 1 - 2 ** (-10 * t);
}

/**
 * The value of a counter at `progress` (0..1) between `from` and `to`.
 * Integers stay integers, so formatted numbers never flicker decimals.
 */
export function countAt(from: number, to: number, progress: number): number {
	const p = Math.min(1, Math.max(0, progress));
	if (p === 1) return to;
	const value = from + (to - from) * easeOutExpo(p);
	return Number.isInteger(from) && Number.isInteger(to)
		? Math.round(value)
		: value;
}

/** "220ms" / "0.3s" → milliseconds; `fallback` for anything else. */
export function parseDurationMs(value: string, fallback = 0): number {
	const match = value.trim().match(/^(\d*\.?\d+)(ms|s)$/);
	if (!match) return fallback;
	const n = Number(match[1]);
	return match[2] === "s" ? n * 1000 : n;
}

/**
 * Current value of a `--duration-*` token in ms, read on `element` (default
 * <html>) so a `[data-motion="off"]` subtree counts. Zero under reduced
 * motion or motion off; `fallback` outside the browser.
 */
export function motionDuration(
	token: `--duration-${string}`,
	fallback = 0,
	element?: Element | null,
): number {
	if (typeof window === "undefined") return fallback;
	const raw = getComputedStyle(
		element ?? document.documentElement,
	).getPropertyValue(token);
	return parseDurationMs(raw, fallback);
}

export const MOTION_STORAGE_KEY = "fuutu:motion";
