/** Read durations through here so reduced motion and `[data-motion="off"]` reach JS too. */

/** "220ms" / ".22s" → milliseconds; `fallback` for anything else. */
export function parseDurationMs(value: string, fallback = 0): number {
	const match = value.trim().match(/^(\d*\.?\d+)(ms|s)$/);
	if (!match) return fallback;
	const n = Number(match[1]);
	return match[2] === "s" ? n * 1000 : n;
}

/** Shortest first. */
export const MOTION_DURATION_TOKENS = [
	"--duration-instant",
	"--duration-fast",
	"--duration-base",
	"--duration-slow",
	"--duration-spring",
	"--duration-spring-bouncy",
] as const;

export const MOTION_EASINGS = [
	"ease-standard",
	"ease-enter",
	"ease-exit",
	"ease-spring",
	"ease-spring-bouncy",
] as const;

/** How long a button shows its check after the work succeeded. */
export const BUTTON_SUCCESS_MS = 1200;

/** Only on the step from pending to done, and only on success. */
export function shouldFlashSuccess(
	wasPending: boolean,
	pending: boolean,
	succeeded: boolean,
): boolean {
	return wasPending && !pending && succeeded;
}

/** Matches `--skeleton-delay` in motion.css. */
export const SKELETON_DELAY_MS = 150;

/** A skeleton mounting this soon after another left shows at once, with no blank gap. */
export const SKELETON_HANDOFF_MS = 200;

/** Content mounting this soon after a visible skeleton left fades in. */
export const REVEAL_WINDOW_MS = 300;
