import { describe, expect, it } from "vitest";

const lib = await import("../../../../tooling/scripts/dev-session-clock.mjs");

/**
 * Owner review K13: a dev server that ran across a machine sleep sends React
 * a Flight time origin that no longer matches the browser's clock, and every
 * route that throws notFound() / redirect() logs "Failed to execute 'measure'
 * on 'Performance': … cannot have a negative time stamp" (vercel/next.js#86060).
 * dev:session restarts such servers; `review` also restarts servers that run
 * an older checkout (stale packages after a merge).
 */
const STARTED = Date.parse("2026-12-06T09:00:00Z");
const HEAD = "06df9ec5";

describe("sysctl sleep/wake times", () => {
	it("parses kern.sleeptime / kern.waketime", () => {
		expect(
			lib.parseSysctlTime(
				"{ sec = 1796551015, usec = 509914 } Sun Dec  6 10:56:55 2026",
			),
		).toBe(1796551015509);
		expect(lib.parseSysctlTime("{ sec = 0, usec = 0 }")).toBeNull();
		expect(lib.parseSysctlTime("")).toBeNull();
		expect(lib.parseSysctlTime(undefined)).toBeNull();
	});
});

describe("dev server staleness", () => {
	const stamp = { startedAt: STARTED, head: HEAD };

	it("is fresh when the machine has not slept since the start and HEAD is the same", () => {
		expect(
			lib.staleReasons(stamp, {
				head: HEAD,
				lastSleep: STARTED - 60_000,
				lastWake: STARTED - 30_000,
			}),
		).toEqual([]);
	});

	it("is stale after a sleep or wake since the start", () => {
		expect(
			lib.staleReasons(stamp, {
				head: HEAD,
				lastSleep: STARTED + 1,
				lastWake: null,
			}),
		).toEqual(["slept"]);
		expect(
			lib.staleReasons(stamp, {
				head: HEAD,
				lastSleep: null,
				lastWake: STARTED + 1,
			}),
		).toEqual(["slept"]);
	});

	it("is stale when the checkout moved on (a merge, a pull)", () => {
		expect(
			lib.staleReasons(stamp, {
				head: "aaaaaaaa",
				lastSleep: null,
				lastWake: null,
			}),
		).toEqual(["head-changed"]);
		expect(
			lib.staleReasons(stamp, {
				head: "aaaaaaaa",
				lastSleep: STARTED + 1,
				lastWake: STARTED + 2,
			}),
		).toEqual(["slept", "head-changed"]);
	});

	it("is stale when the start was never recorded (apps started elsewhere)", () => {
		expect(
			lib.staleReasons(null, { head: HEAD, lastSleep: null, lastWake: null }),
		).toEqual(["unrecorded"]);
		expect(
			lib.staleReasons(
				{ startedAt: "yesterday" },
				{ head: HEAD, lastSleep: null, lastWake: null },
			),
		).toEqual(["unrecorded"]);
	});

	it("does not flag a HEAD it cannot read", () => {
		expect(
			lib.staleReasons(stamp, { head: null, lastSleep: null, lastWake: null }),
		).toEqual([]);
		expect(
			lib.staleReasons(
				{ startedAt: STARTED, head: null },
				{ head: HEAD, lastSleep: null, lastWake: null },
			),
		).toEqual([]);
	});
});
