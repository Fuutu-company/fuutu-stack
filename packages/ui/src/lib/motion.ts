/**
 * Motion helpers. Durations live as CSS tokens in `styles/motion.css`;
 * read them through here so reduced motion and `[data-motion="off"]`
 * reach JS too.
 */

/** "220ms" / ".22s" → milliseconds; `fallback` for anything else. */
export function parseDurationMs(value: string, fallback = 0): number {
	const match = value.trim().match(/^(\d*\.?\d+)(ms|s)$/);
	if (!match) return fallback;
	const n = Number(match[1]);
	return match[2] === "s" ? n * 1000 : n;
}

/** The motion duration tokens, shortest first. */
export const MOTION_DURATION_TOKENS = [
	"--duration-instant",
	"--duration-fast",
	"--duration-base",
	"--duration-slow",
	"--duration-spring",
	"--duration-spring-bouncy",
] as const;

/** The motion easing utilities (`ease-*`). */
export const MOTION_EASINGS = [
	"ease-standard",
	"ease-enter",
	"ease-exit",
	"ease-spring",
	"ease-spring-bouncy",
] as const;

/** How long a button shows its check after the work succeeded. */
export const BUTTON_SUCCESS_MS = 1200;

/**
 * Whether a finished action should flash the success check: only on the
 * step from pending to not pending, and only when it succeeded.
 */
export function shouldFlashSuccess(
	wasPending: boolean,
	pending: boolean,
	succeeded: boolean,
): boolean {
	return wasPending && !pending && succeeded;
}

/**
 * How long a skeleton waits before it shows. A load that finishes sooner
 * never flashes one (matches `--skeleton-delay` in motion.css).
 */
export const SKELETON_DELAY_MS = 150;

/**
 * A skeleton mounting this soon after a visible one left shows at once: route skeleton → the page's own skeleton is one
 * continuous placeholder, not skeleton → blank → skeleton.
 */
export const SKELETON_HANDOFF_MS = 200;

/**
 * After a skeleton that was on screen leaves, content mounting within this
 * window fades in (`motion-reveal`). Content that arrives without a visible
 * skeleton — a cached page — appears without animation.
 */
export const REVEAL_WINDOW_MS = 300;
