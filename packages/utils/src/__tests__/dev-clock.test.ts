import { describe, expect, it } from "vitest";
import { alignTimeOriginWithWallClock } from "../dev-clock";

/**
 * A Node process whose monotonic clock stood still while the machine slept:
 * `timeOrigin + now()` lags the wall clock by the sleep time. React's Flight
 * server sends exactly that sum as its time origin, so every server component
 * time lands before the browser's own origin — and React's errored-component
 * track (a layout or page that throws notFound()/redirect()) passes the
 * negative end to performance.measure, which throws in the browser
 * ("'AppLayout' cannot have a negative time stamp", owner review K13).
 */
function sleptPerformance(sleptMs: number, wallNow: () => number) {
	let mono = 5_000;
	const startWall = wallNow() - mono - sleptMs;
	const perf = {
		now: () => mono,
		advance: (ms: number) => {
			mono += ms;
		},
	} as { now: () => number; advance: (ms: number) => void; timeOrigin: number };
	Object.defineProperty(perf, "timeOrigin", {
		value: startWall,
		configurable: true,
	});
	return perf;
}

describe("alignTimeOriginWithWallClock", () => {
	it("makes timeOrigin + now() equal the wall clock after the machine slept", () => {
		let wall = 1_765_000_000_000;
		const perf = sleptPerformance(6 * 60 * 60 * 1000, () => wall);
		expect(wall - (perf.timeOrigin + perf.now())).toBe(6 * 60 * 60 * 1000);

		alignTimeOriginWithWallClock(perf, () => wall);
		expect(perf.timeOrigin + perf.now()).toBe(wall);

		// Stays aligned as both clocks move on — and after another sleep.
		wall += 250;
		perf.advance(250);
		expect(perf.timeOrigin + perf.now()).toBe(wall);
		wall += 60 * 60 * 1000;
		expect(perf.timeOrigin + perf.now()).toBe(wall);
	});

	it("is idempotent", () => {
		const wall = 1_765_000_000_000;
		const perf = sleptPerformance(1000, () => wall);
		alignTimeOriginWithWallClock(perf, () => wall);
		alignTimeOriginWithWallClock(perf, () => wall);
		expect(perf.timeOrigin + perf.now()).toBe(wall);
	});

	it("works on the real Node performance object", () => {
		alignTimeOriginWithWallClock();
		expect(
			Math.abs(performance.timeOrigin + performance.now() - Date.now()),
		).toBeLessThan(5);
	});
});
