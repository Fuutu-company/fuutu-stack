/**
 * Keeps `performance.timeOrigin + performance.now()` on the wall clock in a
 * long-running dev server.
 *
 * Node's `performance.now()` runs on a monotonic clock that stands still
 * while the machine sleeps, and `timeOrigin` is fixed at process start — so
 * after a laptop slept, their sum lags the wall clock by the sleep time.
 * React's Flight server (dev builds) sends that sum to the browser as its
 * time origin; every server component time then lands before the page's own
 * origin. For a component that throws `notFound()` / `redirect()`, React
 * passes the negative end to `performance.measure`, which throws in the
 * browser: "'AppLayout' cannot have a negative time stamp"
 * (vercel/next.js#86060). Reading the origin from the wall clock removes the
 * drift at its source; nothing is caught or hidden.
 *
 * Call once from `register()` in development only.
 */
export function alignTimeOriginWithWallClock(
	perf: { now: () => number; timeOrigin: number } = performance,
	wallNow: () => number = Date.now,
): void {
	Object.defineProperty(perf, "timeOrigin", {
		get: () => wallNow() - perf.now(),
		configurable: true,
	});
}
