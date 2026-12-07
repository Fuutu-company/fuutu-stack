import { execFileSync, spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * `ci-changes-filter.sh` decides whether CI runs at all. Under pipefail, `grep -q` exiting early
 * killed `echo` with SIGPIPE, the filter answered `code=false` and CI skipped every job on large diffs.
 */

const REPO_ROOT = join(import.meta.dirname, "../../../../");
const FILTER = join(REPO_ROOT, "tooling/scripts/ci-changes-filter.sh");

const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "ci-changes-")));
afterAll(() => rmSync(sandbox, { recursive: true, force: true }));

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function runFilter(name: string, files: string[]): string {
	const repo = join(sandbox, name);
	mkdirSync(repo);
	git(repo, "init", "-q");
	git(repo, "config", "user.email", "test@example.com");
	git(repo, "config", "user.name", "test");
	git(repo, "config", "commit.gpgsign", "false");
	writeFileSync(join(repo, "README.md"), "base\n");
	git(repo, "add", "-A");
	git(repo, "commit", "-qm", "base");
	const base = git(repo, "rev-parse", "HEAD");
	for (const file of files) {
		mkdirSync(join(repo, file, ".."), { recursive: true });
		writeFileSync(join(repo, file), "x\n");
	}
	git(repo, "add", "-A");
	git(repo, "commit", "-qm", "change");

	const output = join(repo, "github-output");
	writeFileSync(output, "");
	const result = spawnSync("bash", [FILTER], {
		cwd: repo,
		encoding: "utf8",
		env: {
			NODE_ENV: "test",
			PATH: process.env.PATH ?? "",
			EVENT_NAME: "push",
			EVENT_BEFORE: base,
			GITHUB_OUTPUT: output,
		},
	});
	expect(result.status, result.stderr).toBe(0);
	return readFileSync(output, "utf8").trim();
}

// Far bigger than a pipe buffer (~1 MB).
const manyDocs = Array.from(
	{ length: 6000 },
	(_, i) =>
		`docs/${"long-directory-name-".repeat(6)}${String(i).padStart(5, "0")}/page.md`,
);

describe("ci-changes-filter.sh", () => {
	it("answers code=true when a code file comes first in a large list", () => {
		expect(runFilter("code-first", ["apps/saas/src/a.ts", ...manyDocs])).toBe(
			"code=true",
		);
	});

	it("answers code=true when the only code file comes last in a large list", () => {
		expect(runFilter("code-last", [...manyDocs, "zz/tooling/b.mjs"])).toBe(
			"code=true",
		);
	});

	it("answers code=false for a docs- and images-only list", () => {
		expect(
			runFilter("docs-only", [
				...manyDocs.slice(0, 200),
				".fuutu/visual-baselines/saas/a-chromium-linux.png",
				"CHANGELOG.md",
			]),
		).toBe("code=false");
	});
});

/** Use a here-string (`grep -q … <<<"$var"`) instead. */
describe("CI shell code avoids `| grep -q` under pipefail", () => {
	const files = [
		...readdirSync(join(REPO_ROOT, ".github/workflows"))
			.filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
			.map((f) => join(REPO_ROOT, ".github/workflows", f)),
		...readdirSync(join(REPO_ROOT, "tooling/scripts"))
			.filter((f) => f.endsWith(".sh"))
			.map((f) => join(REPO_ROOT, "tooling/scripts", f)),
	];
	const pipedQuietGrep = /\|\s*grep\s+(-\w*\s+)*-\w*q/;

	for (const file of files) {
		it(relative(REPO_ROOT, file), () => {
			const source = readFileSync(file, "utf8");
			// Workflows: a `shell: bash` step also runs with pipefail.
			if (!/pipefail|shell:\s*bash/.test(source)) return;
			const offending = source
				.split("\n")
				.map((line, i) => ({ line: line.trim(), at: i + 1 }))
				.filter(({ line }) => !line.startsWith("#"))
				.filter(({ line }) => pipedQuietGrep.test(line))
				.map(({ line, at }) => `${at}: ${line}`);
			expect(offending).toEqual([]);
		});
	}
});
