import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Skeleton } from "../components/skeleton";
import {
	parseDurationMs,
	REVEAL_WINDOW_MS,
	SKELETON_DELAY_MS,
	SKELETON_HANDOFF_MS,
} from "../lib/motion";
import { createSkeletonPresence } from "../lib/skeleton-presence";

const MOTION_CSS = readFileSync(
	join(import.meta.dirname, "../styles/motion.css"),
	"utf8",
);

/** A manual clock: timers fire only when the test advances time. */
function fakeClock() {
	let now = 0;
	let nextId = 1;
	const timers = new Map<number, { at: number; fn: () => void }>();
	return {
		now: () => now,
		setTimeout: (fn: () => void, ms: number) => {
			const id = nextId++;
			timers.set(id, { at: now + ms, fn });
			return id;
		},
		clearTimeout: (id: unknown) => {
			timers.delete(id as number);
		},
		advance(ms: number) {
			now += ms;
			for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
				if (t.at <= now) {
					timers.delete(id);
					t.fn();
				}
			}
		},
	};
}

function setup() {
	const clock = fakeClock();
	const reveals: boolean[] = [];
	const presence = createSkeletonPresence(clock, (on) => reveals.push(on));
	return { clock, reveals, presence };
}

describe("skeleton presence", () => {
	it("waits before a skeleton shows: a fast load never flashes one", () => {
		const { clock, reveals, presence } = setup();
		const s = presence.mount();
		expect(s.instant).toBe(false);
		clock.advance(SKELETON_DELAY_MS - 10);
		s.unmount();
		// Never on screen → the content that replaces it does not animate.
		expect(reveals).toEqual([]);
	});

	it("a skeleton that was on screen hands off: content reveals, a follow-up skeleton shows at once", () => {
		const { clock, reveals, presence } = setup();
		const route = presence.mount();
		clock.advance(SKELETON_DELAY_MS + 50);
		route.unmount();
		expect(reveals).toEqual([true]);
		// The page's client component shows its own skeleton right after:
		// no blank gap between the two.
		const client = presence.mount();
		expect(client.instant).toBe(true);
		client.unmount();
		clock.advance(REVEAL_WINDOW_MS);
		expect(reveals.at(-1)).toBe(false);
	});

	it("a skeleton that stays on screen elsewhere does not skip the delay", () => {
		// Regression: /design shows Skeleton samples permanently; counting
		// them as "a skeleton is visible" made every other skeleton instant.
		const { clock, presence } = setup();
		presence.mount();
		clock.advance(SKELETON_DELAY_MS * 4);
		expect(presence.mount().instant).toBe(false);
	});

	it("delays again once the last skeleton is long gone", () => {
		const { clock, presence } = setup();
		const s = presence.mount();
		clock.advance(SKELETON_DELAY_MS);
		s.unmount();
		clock.advance(SKELETON_HANDOFF_MS + 1);
		expect(presence.mount().instant).toBe(false);
	});

	it("keeps the delay and windows short", () => {
		expect(SKELETON_DELAY_MS).toBeGreaterThanOrEqual(120);
		expect(SKELETON_DELAY_MS).toBeLessThanOrEqual(200);
		expect(SKELETON_HANDOFF_MS).toBeLessThanOrEqual(250);
		expect(REVEAL_WINDOW_MS).toBeLessThanOrEqual(400);
	});
});

describe("skeleton motion (motion.css)", () => {
	it("Skeleton renders the delayed-appearance utility", () => {
		const html = renderToString(createElement(Skeleton));
		expect(html).toContain("motion-skeleton");
		expect(html).toContain('data-slot="skeleton"');
	});

	it("the CSS delay matches SKELETON_DELAY_MS", () => {
		const value = MOTION_CSS.match(/--skeleton-delay:\s*([^;]+);/)?.[1] ?? "";
		expect(parseDurationMs(value, Number.NaN)).toBe(SKELETON_DELAY_MS);
	});

	it("the skeleton has no entrance animation: hidden, then shown in one step", () => {
		const css = MOTION_CSS.slice(
			MOTION_CSS.indexOf("@utility motion-skeleton"),
		);
		expect(css).toMatch(/@starting-style\s*\{\s*visibility:\s*hidden;/);
		expect(css).toMatch(/transition-duration:\s*0s;/);
	});

	it("content reveals only in the window after a visible skeleton, as a short fade", () => {
		expect(MOTION_CSS).toMatch(
			/:root\s*\{[^}]*--motion-reveal-duration:\s*0ms;/,
		);
		expect(MOTION_CSS).toMatch(
			/:root\[data-motion-reveal\]\s*\{\s*--motion-reveal-duration:\s*var\(--duration-fast\);/,
		);
		const reveal = MOTION_CSS.match(
			/@utility motion-reveal\s*\{([^}]*)\}/,
		)?.[1];
		expect(reveal).toContain("motion-fade-in var(--motion-reveal-duration)");
	});

	it("route changes never use the View Transitions API (the shell never animates)", () => {
		expect(MOTION_CSS).not.toContain("::view-transition");
	});
});
