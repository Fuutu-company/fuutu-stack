import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// In `dependencies`, CLI tools ship with the production install and count in `pnpm audit --prod`.

const REPO_ROOT = join(import.meta.dirname, "../../../../");
const CLI_ONLY = ["shadcn"];

describe("runtime dependency guard", () => {
	it.each(["saas", "marketing", "docs"])(
		"apps/%s keeps CLI-only packages out of dependencies",
		(app) => {
			const pkg = JSON.parse(
				readFileSync(join(REPO_ROOT, "apps", app, "package.json"), "utf-8"),
			) as { dependencies?: Record<string, string> };
			for (const name of CLI_ONLY) {
				expect(Object.keys(pkg.dependencies ?? {})).not.toContain(name);
			}
		},
	);
});
