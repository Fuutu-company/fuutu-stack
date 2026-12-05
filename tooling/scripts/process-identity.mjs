/**
 * Before the kit's tooling signals a process it checks that the PID is still
 * ours. PID files (`.fuutu/session/dev.pid`, review state) outlive their
 * processes, and macOS hands PIDs out again within hours — a blind
 * `process.kill(-pid)` would then stop whatever owns that PID now (Docker
 * Desktop, an editor, …). Pure except for `psList()`.
 */
import { spawnSync } from "node:child_process";

/** `ps -axo pid=,pgid=,command=` of the whole machine ("" when unavailable). */
export function psList() {
	if (process.platform === "win32") return "";
	const r = spawnSync("ps", ["-axo", "pid=,pgid=,command="], {
		encoding: "utf8",
		maxBuffer: 32 * 1024 * 1024,
	});
	return r.status === 0 ? r.stdout : "";
}

export function parsePs(output) {
	const rows = [];
	for (const line of output.split("\n")) {
		const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
		if (m) rows.push({ pid: Number(m[1]), pgid: Number(m[2]), command: m[3] });
	}
	return rows;
}

/**
 * Is `pid` the leader of the `pnpm dev` process group dev-session started in
 * this checkout (`root`)? The leader runs `pnpm dev`; a member of its group
 * runs from `<root>/…` (turbo, next), which tells checkouts apart.
 * @returns {{ ok: boolean, reason: string }}
 */
export function devGroupIsOurs({ pid, root, ps = psList }) {
	if (!Number.isInteger(pid) || pid <= 1)
		return { ok: false, reason: "no valid pid" };
	const rows = parsePs(ps());
	const leader = rows.find((r) => r.pid === pid);
	if (!leader) return { ok: false, reason: `pid ${pid} is not running` };
	if (leader.pgid !== pid) {
		return {
			ok: false,
			reason: `pid ${pid} is not a process group leader (pid reused)`,
		};
	}
	if (!/\bpnpm(\.c?js)?\s+(run\s+)?dev\b/.test(leader.command)) {
		return {
			ok: false,
			reason: `pid ${pid} is not \`pnpm dev\` but "${leader.command.slice(0, 80)}" (pid reused)`,
		};
	}
	const prefix = `${root.replace(/\/$/, "")}/`;
	const ours = rows.some((r) => r.pgid === pid && r.command.includes(prefix));
	if (!ours)
		return {
			ok: false,
			reason: `pid ${pid} is \`pnpm dev\` of an other checkout`,
		};
	return { ok: true, reason: "ours" };
}

/** Is `pid` the browser started with our `--user-data-dir=<profile>`? */
export function browserIsOurs({ pid, profile, ps = psList }) {
	if (!Number.isInteger(pid) || pid <= 1)
		return { ok: false, reason: "no valid pid" };
	const row = parsePs(ps()).find((r) => r.pid === pid);
	if (!row) return { ok: false, reason: `pid ${pid} is not running` };
	const flag = `--user-data-dir=${profile}`;
	const idx = row.command.indexOf(flag);
	const exact =
		idx >= 0 && /^(\s|$)/.test(row.command.slice(idx + flag.length));
	return exact
		? { ok: true, reason: "ours" }
		: { ok: false, reason: `pid ${pid} is not our browser (pid reused)` };
}

/**
 * `plutil` edits for a named browser app copy. With a custom icon the
 * asset-catalog icon (`CFBundleIconName` → Assets.car) must go: macOS
 * prefers it over `CFBundleIconFile`, so the badged .icns would be ignored.
 */
export function bundlePlistEdits({ name, id, icon }) {
	const edits = [
		["-replace", "CFBundleName", "-string", name],
		["-replace", "CFBundleDisplayName", "-string", name],
		["-replace", "CFBundleIdentifier", "-string", `dev.fuutu.browser.${id}`],
	];
	if (icon) edits.push(["-remove", "CFBundleIconName"]);
	return edits;
}

/**
 * Environment variables agent hosts use to tag the process tree they
 * supervise: when the agent ends, the host signals every process that
 * carries the tag — even one in its own session, reparented to launchd.
 * (Orca: ORCA_PROVIDER_TREE.) Add more with FUUTU_DETACH_DROP_ENV=A,B.
 */
export const HOST_TREE_TAGS = ["ORCA_PROVIDER_TREE"];

/** `env` without host tree tags — for processes that must outlive the agent. */
export function detachedEnv(env) {
	const extra = (env.FUUTU_DETACH_DROP_ENV ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	const drop = new Set([...HOST_TREE_TAGS, ...extra]);
	return Object.fromEntries(Object.entries(env).filter(([k]) => !drop.has(k)));
}
