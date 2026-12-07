/**
 * When a session's dev servers need a restart. Pure; dev-session.mjs reads the inputs.
 * `slept`: a server that ran across a sleep logs negative time stamps from React (vercel/next.js#86060).
 * `head-changed`: may run old `packages/*` code. `unrecorded`: started outside dev:session.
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
