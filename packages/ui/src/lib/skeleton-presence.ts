import {
	REVEAL_WINDOW_MS,
	SKELETON_DELAY_MS,
	SKELETON_HANDOFF_MS,
} from "./motion";

/** Injectable for tests. */
export interface PresenceClock {
	now(): number;
	setTimeout(fn: () => void, ms: number): unknown;
	clearTimeout(id: unknown): void;
}

export interface SkeletonMount {
	/** Handoff from another skeleton: skip the delay. */
	instant: boolean;
	unmount(): void;
}

/** Decides app-wide whether a skeleton waits before showing and whether its replacement fades in. */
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
