import {
	REVEAL_WINDOW_MS,
	SKELETON_DELAY_MS,
	SKELETON_HANDOFF_MS,
} from "./motion";

/** The timer functions the tracker needs — injectable for tests. */
export interface PresenceClock {
	now(): number;
	setTimeout(fn: () => void, ms: number): unknown;
	clearTimeout(id: unknown): void;
}

export interface SkeletonMount {
	/** Show at once (a handoff from another skeleton), skip the delay. */
	instant: boolean;
	unmount(): void;
}

/**
 * Tracks skeletons app-wide to decide two things: whether a new skeleton
 * waits `SKELETON_DELAY_MS` before it shows (not when it takes over from
 * one that just left), and whether the content replacing one fades in (`onReveal(true)` for
 * `REVEAL_WINDOW_MS` after a skeleton that was visible leaves).
 */
export function createSkeletonPresence(
	clock: PresenceClock,
	onReveal: (active: boolean) => void,
) {
	let lastHiddenAt = Number.NEGATIVE_INFINITY;
	let revealTimer: unknown;

	return {
		mount(): SkeletonMount {
			const instant = clock.now() - lastHiddenAt < SKELETON_HANDOFF_MS;
			let shown = false;
			const show = () => {
				shown = true;
			};
			let timer: unknown;
			if (instant) show();
			else timer = clock.setTimeout(show, SKELETON_DELAY_MS);
			return {
				instant,
				unmount() {
					clock.clearTimeout(timer);
					if (!shown) return;
					shown = false;
					lastHiddenAt = clock.now();
					onReveal(true);
					clock.clearTimeout(revealTimer);
					revealTimer = clock.setTimeout(
						() => onReveal(false),
						REVEAL_WINDOW_MS,
					);
				},
			};
		},
	};
}
