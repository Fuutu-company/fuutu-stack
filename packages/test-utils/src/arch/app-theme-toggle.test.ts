import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One light/dark switch: SaaS, marketing and docs each wire the shared
 * `@fuutu/ui` `ThemeToggle` to next-themes and `config.theme`, and no other
 * file switches the theme. A fourth toggle with its own look or behaviour
 * fails here.
 */

const REPO = join(import.meta.dirname, "../../../..");

/** The only files that may call next-themes' `setTheme`: the app wirings. */
const WIRINGS = [
	"apps/saas/src/modules/app/components/theme-toggle.tsx",
	"apps/saas/src/modules/app/design-system/components/components/theme-toggle-demo.tsx",
	"apps/marketing/src/modules/shared/components/theme-toggle.tsx",
	"apps/docs/src/components/shell/docs-actions.tsx",
];

function sourceFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		if (entry === "node_modules" || entry.startsWith(".")) continue;
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) sourceFiles(path, out);
		else if (/\.tsx?$/.test(entry)) out.push(path);
	}
	return out;
}

const read = (file: string) => readFileSync(join(REPO, file), "utf8");

describe("theme toggle wiring", () => {
	it.each(WIRINGS)("%s renders the shared toggle with config.theme", (file) => {
		const source = read(file);
		expect(source).toMatch(
			/import \{[^}]*\bThemeToggle\b[^}]*\} from "@fuutu\/ui"/,
		);
		expect(source).toContain("modes={config.theme.modes}");
		expect(source).toContain("onThemeChange={setTheme}");
		expect(source).toMatch(/label=\{t\(/);
	});

	it("no other file switches the theme", () => {
		const offenders = ["saas", "marketing", "docs"].flatMap((app) =>
			sourceFiles(join(REPO, "apps", app, "src"))
				.map((file) => file.slice(REPO.length + 1))
				.filter((file) => !WIRINGS.includes(file))
				.filter((file) => /\bsetTheme\b/.test(read(file))),
		);
		expect(offenders).toEqual([]);
	});

	it("docs keeps Fumadocs' own theme switch off", () => {
		expect(read("apps/docs/src/app/layout.tsx")).toContain(
			"theme={{ enabled: false }}",
		);
	});
});
