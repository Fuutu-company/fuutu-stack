import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The dev apps and browsers must outlive the agent that started them: the
 * developer reviews until they accept. Agent hosts tag the process tree they
 * supervise with an environment variable and, when the agent ends, signal
 * every process carrying the tag — whatever its session or parent. So the
 * long-lived processes start without those tags, in their own session, with
 * stdin closed and SIGHUP ignored (`nohup`).
 */
const REPO_ROOT = join(import.meta.dirname, "../../../../");
const lib = await import("../../../../tooling/scripts/process-identity.mjs");
const read = (f: string) =>
	readFileSync(join(REPO_ROOT, "tooling/scripts", f), "utf8");

describe("detachedEnv", () => {
	it("drops agent-host process-tree tags and keeps everything else", () => {
		const env = lib.detachedEnv({
			PATH: "/bin",
			DATABASE_URL: "postgres://x",
			ORCA_PROVIDER_TREE: "feb411",
			ORCA_WORKTREE_ID: "w",
			NODE_ENV: "development",
		});
		expect(env).toEqual({
			PATH: "/bin",
			DATABASE_URL: "postgres://x",
			ORCA_WORKTREE_ID: "w",
			NODE_ENV: "development",
		});
	});

	it("FUUTU_DETACH_DROP_ENV adds more tags (comma-separated)", () => {
		const env = lib.detachedEnv({
			PATH: "/bin",
			MY_HOST_TREE: "1",
			FUUTU_DETACH_DROP_ENV: "MY_HOST_TREE, OTHER",
		});
		expect(env).toEqual({
			PATH: "/bin",
			FUUTU_DETACH_DROP_ENV: "MY_HOST_TREE, OTHER",
		});
	});

	it("does not change the input", () => {
		const input = { ORCA_PROVIDER_TREE: "x" };
		lib.detachedEnv(input);
		expect(input).toEqual({ ORCA_PROVIDER_TREE: "x" });
	});
});

describe("long-lived processes start detached and untagged", () => {
	it("`pnpm dev` runs under nohup, own session, stdin closed, untagged env", () => {
		const src = read("dev-session.mjs");
		const at = src.indexOf('spawn("nohup", ["pnpm", "dev"]');
		expect(at, "pnpm dev is started through nohup").toBeGreaterThan(-1);
		const call = src.slice(at, at + 300);
		expect(call).toMatch(/detached: true/);
		expect(call).toMatch(/stdio: \["ignore"/);
		expect(call).toMatch(/env: detachedEnv\(/);
		expect(src).not.toMatch(/spawn\("pnpm", \["dev"\]/);
	});

	it("the background `start` of `ensure` and every browser launch are untagged", () => {
		const src = read("dev-session.mjs");
		const ensure = src.slice(src.indexOf('if (command === "ensure")'));
		expect(ensure).toMatch(/env: detachedEnv\(process\.env\)/);
		const review = read("dev-session-review.mjs");
		const spawnBrowser = review.slice(
			review.indexOf("export function spawnBrowser"),
			review.indexOf("export async function openPage"),
		);
		expect(spawnBrowser).toMatch(/env: detachedEnv\(process\.env\)/);
	});
});
