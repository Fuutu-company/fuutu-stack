import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Stale PIDs: `.fuutu/session/dev.pid` and the review state outlive their
 * processes, and macOS reuses PIDs within hours. Tooling may signal a PID or
 * process group only after proving it is still ours — otherwise it would hit
 * whatever process got that PID (e.g. Docker Desktop's backend).
 */
const REPO_ROOT = join(import.meta.dirname, "../../../../");
const lib = await import("../../../../tooling/scripts/process-identity.mjs");

const ROOT = "/work/app";
const PS_DEV = `
95347 95347 node /Users/me/.nvm/versions/node/v24/bin/pnpm dev
95359 95347 sh -c node tooling/scripts/ports.mjs ensure && dotenv -c -- turbo dev
95388 95347 /work/app/node_modules/.pnpm/@turbo+darwin-arm64@2/node_modules/@turbo/darwin-arm64/bin/turbo dev
  777   777 /Applications/Docker.app/Contents/MacOS/com.docker.backend
  778   777 /Applications/Docker.app/Contents/MacOS/com.docker.backend services
 4242  4242 node /Users/me/.nvm/versions/node/v24/bin/pnpm dev
 4250  4242 /other/app/node_modules/.pnpm/@turbo+darwin-arm64@2/node_modules/@turbo/darwin-arm64/bin/turbo dev
 5000  5000 /x/Review.app/Contents/MacOS/Google Chrome for Testing --window-name=R --user-data-dir=/work/app/.fuutu/browser/review-admin --remote-debugging-port=0
 5001  5000 /x/Review.app/Contents/Frameworks/Helper --type=renderer --user-data-dir=/work/app/.fuutu/browser/review-admin
`;

describe("process identity: parsing ps", () => {
	it("reads pid, pgid and the full command", () => {
		const rows = lib.parsePs(PS_DEV);
		expect(rows[0]).toEqual({
			pid: 95347,
			pgid: 95347,
			command: "node /Users/me/.nvm/versions/node/v24/bin/pnpm dev",
		});
		expect(rows).toHaveLength(9);
	});
});

describe("dev process group", () => {
	const check = (pid: number, ps = PS_DEV) =>
		lib.devGroupIsOurs({ pid, root: ROOT, ps: () => ps });

	it("accepts our `pnpm dev` group (leader + a member under this checkout)", () => {
		expect(check(95347)).toEqual({ ok: true, reason: "ours" });
	});

	it("rejects a reused PID that now belongs to another program (Docker)", () => {
		expect(check(777)).toMatchObject({ ok: false });
		expect(check(777).reason).toMatch(/not `pnpm dev`/);
	});

	it("rejects another checkout's `pnpm dev`", () => {
		expect(check(4242)).toMatchObject({ ok: false });
		expect(check(4242).reason).toMatch(/other checkout/);
	});

	it("rejects a PID that is gone or not a group leader", () => {
		expect(check(12345).reason).toMatch(/not running/);
		expect(check(95359).reason).toMatch(/not a process group leader/);
	});

	it("rejects anything when ps is unavailable", () => {
		expect(check(95347, "")).toMatchObject({ ok: false });
		expect(
			lib.devGroupIsOurs({ pid: Number.NaN, root: ROOT, ps: () => PS_DEV }).ok,
		).toBe(false);
	});
});

describe("review browser process", () => {
	const profile = "/work/app/.fuutu/browser/review-admin";
	const check = (pid: number) =>
		lib.browserIsOurs({ pid, profile, ps: () => PS_DEV });

	it("accepts the browser started with our profile", () => {
		expect(check(5000).ok).toBe(true);
	});

	it("rejects a reused PID or another profile", () => {
		expect(check(777).ok).toBe(false);
		expect(
			lib.browserIsOurs({
				pid: 5000,
				profile: "/work/app/.fuutu/browser/review-member",
				ps: () => PS_DEV,
			}).ok,
		).toBe(false);
		expect(check(99999).ok).toBe(false);
	});
});

describe("kit scripts never signal an unverified PID", () => {
	it("every process.kill in dev-session tooling is guarded by an identity check", () => {
		for (const file of ["dev-session.mjs", "dev-session-review.mjs"]) {
			const src = readFileSync(
				join(REPO_ROOT, "tooling/scripts", file),
				"utf8",
			);
			const kills = src.match(/process\.kill\([^)]*"SIG[A-Z]+"\)/g) ?? [];
			for (const kill of kills) {
				const at = src.indexOf(kill);
				const before = src.slice(Math.max(0, at - 400), at);
				expect(before, `${file}: ${kill}`).toMatch(
					/(devGroupIsOurs|browserIsOurs)\(/,
				);
			}
		}
	});
});

describe("named browser app: plist edits", () => {
	it("renames the app and, with a custom icon, drops the asset-catalog icon", () => {
		const edits = lib.bundlePlistEdits({
			name: "Review · Audit",
			id: "s1.review.admin",
			icon: true,
		});
		expect(edits).toEqual([
			["-replace", "CFBundleName", "-string", "Review · Audit"],
			["-replace", "CFBundleDisplayName", "-string", "Review · Audit"],
			[
				"-replace",
				"CFBundleIdentifier",
				"-string",
				"dev.fuutu.browser.s1.review.admin",
			],
			// macOS prefers CFBundleIconName (Assets.car) over CFBundleIconFile.
			["-remove", "CFBundleIconName"],
		]);
		expect(
			lib.bundlePlistEdits({ name: "Dev · x", id: "s1.session", icon: false }),
		).toHaveLength(3);
	});
});
