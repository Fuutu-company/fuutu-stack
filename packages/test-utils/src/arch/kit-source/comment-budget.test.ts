import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Comments are read by every coding agent working on the kit, so they stay short:
 * the non-obvious why, no history or internal ids. Longer explanations go to the docs (`Docs: <slug>`).
 */
const ROOT = join(import.meta.dirname, "../../../../..");
const SKIP = /(^|\/)(generated|zod|migrations|\.source)\//;
const SOURCE = /\.(ts|tsx|mts|mjs|js)$/;
const MAX_BLOCK_LINES = 8;
const MAX_COMMENT_SHARE = 0.04;
const INTERNAL_ID =
	/\b(QA|Review) [A-Z]?\d|\bT-\d{3}\b|\bbatch \d+\b|\(Follow-up\)/;
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;

// App-owned extension points explain how to fill them; license, fingerprint and telemetry wording stays intact.
const longBlocksAllowed = (file: string) =>
	/^(app-|server-init\.|proxy-public\.|custom-routes\.|api-key-scopes\.)/.test(
		basename(file),
	) ||
	/^(packages\/(config\/index\.ts|license\/|telemetry\/)|apps\/[^/]+\/(next\.config\.ts|src\/proxy\.ts))/.test(
		file,
	);

// Tracked files only: build output and generated code never count.
const files = execFileSync("git", ["ls-files", "apps", "packages", "tooling"], {
	cwd: ROOT,
	encoding: "utf8",
})
	.split("\n")
	.filter(
		(file) => SOURCE.test(file) && !/\.d\.m?ts$/.test(file) && !SKIP.test(file),
	)
	.map((file) => ({
		file,
		lines: readFileSync(join(ROOT, file), "utf8").split("\n"),
	}));

describe("comment budget", () => {
	it("no internal ticket, QA or review ids in comments", () => {
		const hits = files.flatMap(({ file, lines }) =>
			lines.flatMap((line, i) =>
				COMMENT_LINE.test(line) && INTERNAL_ID.test(line)
					? [`${file}:${i + 1}`]
					: [],
			),
		);
		expect(hits).toEqual([]);
	});

	it(`no comment block longer than ${MAX_BLOCK_LINES} lines`, () => {
		const hits: string[] = [];
		for (const { file, lines } of files) {
			if (longBlocksAllowed(file)) continue;
			let run = 0;
			lines.forEach((line, i) => {
				run = COMMENT_LINE.test(line) ? run + 1 : 0;
				if (run === MAX_BLOCK_LINES + 1)
					hits.push(`${file}:${i + 1 - MAX_BLOCK_LINES}`);
			});
		}
		expect(hits).toEqual([]);
	});

	it(`comments stay under ${MAX_COMMENT_SHARE * 100}% of all source lines`, () => {
		const total = files.reduce((sum, { lines }) => sum + lines.length, 0);
		const comments = files.reduce(
			(sum, { lines }) =>
				sum + lines.filter((line) => COMMENT_LINE.test(line)).length,
			0,
		);
		expect(comments / total).toBeLessThan(MAX_COMMENT_SHARE);
	});
});
