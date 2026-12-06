/**
 * When the dev servers of a session are stale and need a restart
 * (dev-session.mjs). Pure functions; dev-session.mjs reads the inputs.
 *
 * - `slept`: the machine slept or woke after the servers started. A dev
 *   server that ran across a sleep sends React a Flight time origin that no
 *   longer matches the browser's clock (the wall clock is resynced on wake);
 *   every route that throws `notFound()` / `redirect()` then logs "Failed to
 *   execute 'measure' on 'Performance': … cannot have a negative time stamp"
 *   (vercel/next.js#86060, owner review K13). A restart clears it.
 * - `head-changed`: the checkout moved on since the start (merge, pull) — the
 *   servers may still run old `packages/*` code.
 * - `unrecorded`: the start was never recorded (apps started outside
 *   dev:session, or by an older version of it).
 */

/** `{ sec = 1796551015, usec = 509914 } …` (sysctl kern.sleeptime/waketime) → epoch ms. */
export function parseSysctlTime(value) {
	const match = /\{\s*sec\s*=\s*(\d+),\s*usec\s*=\s*(\d+)\s*\}/.exec(
		String(value ?? ""),
	);
	if (!match) return null;
	const ms = Number(match[1]) * 1000 + Math.floor(Number(match[2]) / 1000);
	return ms > 0 ? ms : null;
}

/**
 * Why servers started at `stamp` ({ startedAt: epoch ms, head }) are stale
 * now: `[]` when they are not.
 */
export function staleReasons(stamp, { head, lastSleep, lastWake }) {
	if (!stamp || !Number.isFinite(stamp.startedAt)) return ["unrecorded"];
	const reasons = [];
	if (
		(lastSleep !== null && lastSleep > stamp.startedAt) ||
		(lastWake !== null && lastWake > stamp.startedAt)
	) {
		reasons.push("slept");
	}
	if (stamp.head && head && stamp.head !== head) reasons.push("head-changed");
	return reasons;
}
