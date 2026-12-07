import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// One light/dark switch: each app wires the shared `ThemeToggle`, and no other file switches the theme.

const REPO = join(import.meta.dirname, "../../../..");

const WIRINGS = [
	"apps/saas/src/modules/app/components/theme-toggle.tsx",
	"apps/saas/src/modules/app/design-system/components/components/theme-toggle-demo.tsx",
	"apps/marketing/src/modules/shared/components/theme-toggle.tsx",
	"apps/docs/src/components/theme-toggle.tsx",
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

	it("docs keeps Fumadocs' own theme provider off", () => {
		expect(read("apps/docs/src/app/layout.tsx")).toContain(
			"theme={{ enabled: false }}",
		);
	});

	it("the docs home replaces Fumadocs' theme switch with the shared toggle", () => {
		const home = read("apps/docs/src/app/[locale]/page.tsx");
		expect(home).toMatch(/themeSwitch:\s*ThemeToggle\b/);
		expect(home).toContain('from "@/components/theme-toggle"');
	});

	it("the docs shell renders the shared toggle", () => {
		const actions = read("apps/docs/src/components/shell/docs-actions.tsx");
		expect(actions).toContain('from "@/components/theme-toggle"');
		expect(actions).toContain("<ThemeToggle />");
	});
});
