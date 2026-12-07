import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../../../..");
const includes: string[] = JSON.parse(
	readFileSync(join(root, "biome.json"), "utf8"),
).files.includes;

describe("biome config", () => {
	// A `**/` pattern also matches a worktree's own absolute path, so Biome would check nothing inside one.
	it("excludes Claude worktrees only at the repo root", () => {
		expect(includes).toContain("!.claude/worktrees");
		expect(includes).not.toContain("!**/.claude/worktrees");
	});
});
