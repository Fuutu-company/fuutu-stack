import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard test: every component exported from `@fuutu/ui` is on the `/design`
 * page — imported by the page itself, or by a real app component the page
 * renders (the app shell, the auth forms) — so the live style guide cannot
 * silently fall behind the component library.
 *
 * TypeScript 7 ships no JavaScript compiler API, so exports are collected by
 * following the `export * from` chain of the barrel and parsing the export
 * declarations in each module.
 */

const REPO_ROOT = join(import.meta.dirname, "../../../../");
const UI_INDEX = join(REPO_ROOT, "packages/ui/src/index.ts");
const SAAS_SRC = join(REPO_ROOT, "apps/saas/src");
const DESIGN_DIR = join(SAAS_SRC, "modules/app/design-system");

/** `apps/saas/tsconfig.json` paths. */
const APP_ALIASES: [prefix: string, dir: string][] = [
	["@/", SAAS_SRC],
	["@app/", join(SAAS_SRC, "modules/app")],
	["@auth/", join(SAAS_SRC, "modules/auth")],
	["@shared/", join(SAAS_SRC, "modules/shared")],
];

function resolveModule(from: string, specifier: string): string | null {
	return resolveBase(join(dirname(from), specifier));
}

function resolveBase(base: string): string | null {
	for (const candidate of [
		`${base}.ts`,
		`${base}.tsx`,
		join(base, "index.ts"),
		join(base, "index.tsx"),
	]) {
		if (existsSync(candidate)) return candidate;
	}
	return null;
}

function specifierName(raw: string): string | null {
	const spec = raw.trim();
	if (!spec || spec.startsWith("type ")) return null;
	const parts = spec.split(/\s+as\s+/);
	return (parts[1] ?? parts[0] ?? "").trim() || null;
}

/** Value exports of a module, following `export * from` and re-exports. */
function collectValueExports(file: string, seen = new Set<string>()): string[] {
	if (seen.has(file)) return [];
	seen.add(file);
	const source = readFileSync(file, "utf8");
	const names: string[] = [];

	for (const m of source.matchAll(
		/^export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]*)/gm,
	)) {
		if (m[1]) names.push(m[1]);
	}
	for (const m of source.matchAll(
		/^export\s*\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/gm,
	)) {
		for (const raw of (m[1] ?? "").split(",")) {
			const name = specifierName(raw);
			if (name) names.push(name);
		}
	}
	for (const m of source.matchAll(/^export\s*\*\s*from\s*["']([^"']+)["']/gm)) {
		const target = m[1] ? resolveModule(file, m[1]) : null;
		if (target) names.push(...collectValueExports(target, seen));
	}
	return names;
}

/**
 * Parts that `DialogContent`, `SheetContent` and `SelectContent` already
 * compose internally. They need their Radix parent's context, so they cannot
 * render on their own; the page shows them through those parents.
 */
const COMPOSED_INTERNALLY: Record<string, string> = {
	DialogOverlay: "DialogContent",
	DialogPortal: "DialogContent",
	SheetOverlay: "SheetContent",
	SheetPortal: "SheetContent",
	SelectScrollUpButton: "SelectContent",
	SelectScrollDownButton: "SelectContent",
};

/**
 * Parts the page deliberately does not demo on their own because they only
 * work in the real app shell, mapped to the app file that renders them.
 * `SidebarRail` toggles the sidebar it borders: a standalone demo showed a
 * "Toggle sidebar" hover line that could do nothing. The real app sidebar
 * (far left, and the shell preview on `/design`) shows the working rail.
 */
const SHOWN_IN_APP_SHELL: Record<string, string> = {
	SidebarRail: "apps/saas/src/modules/app/components/sidebar.tsx",
};

/** Components and hooks start uppercase and contain a lowercase letter; UPPER_SNAKE constants are data. */
function isComponentName(name: string): boolean {
	return /^[A-Z]/.test(name) && /[a-z]/.test(name);
}

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) walk(full, out);
		else if (/\.tsx?$/.test(name)) out.push(full);
	}
	return out;
}

/** Names imported from "@fuutu/ui" (type-only imports included: `typeof X` is a use). */
function collectUiImports(files: string[]): Set<string> {
	const imported = new Set<string>();
	for (const file of files) {
		const source = readFileSync(file, "utf8");
		for (const m of source.matchAll(
			/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']@fuutu\/ui["']/g,
		)) {
			for (const raw of (m[1] ?? "").split(",")) {
				const original = raw
					.trim()
					.replace(/^type\s+/, "")
					.split(/\s+as\s+/)[0]
					?.trim();
				if (original) imported.add(original);
			}
		}
	}
	return imported;
}

/** An app-source import of `file` (relative or tsconfig alias), resolved. */
function resolveAppImport(file: string, specifier: string): string | null {
	if (specifier.startsWith(".")) return resolveModule(file, specifier);
	for (const [prefix, dir] of APP_ALIASES) {
		if (specifier.startsWith(prefix)) {
			return resolveBase(join(dir, specifier.slice(prefix.length)));
		}
	}
	return null;
}

/**
 * The real app modules the `/design` page renders (app shell, auth forms),
 * with everything they import from the app in turn.
 */
function collectRenderedAppFiles(designFiles: string[]): string[] {
	const seen = new Set<string>();
	const queue = [...designFiles];
	while (queue.length > 0) {
		const file = queue.pop() as string;
		const source = readFileSync(file, "utf8");
		for (const m of source.matchAll(
			/^import\s+(?!type\s)[^;]*?from\s*["']([^"']+)["']/gm,
		)) {
			const target = m[1] ? resolveAppImport(file, m[1]) : null;
			if (!target || target.startsWith(DESIGN_DIR) || seen.has(target)) {
				continue;
			}
			seen.add(target);
			queue.push(target);
		}
	}
	return [...seen];
}

/** The `/design` module is optional: a buyer who deletes it should not get a red suite. */
describe.skipIf(!existsSync(DESIGN_DIR))("/design page coverage", () => {
	const exported = [...new Set(collectValueExports(UI_INDEX))]
		.filter(isComponentName)
		.sort();

	it("finds the @fuutu/ui component exports", () => {
		expect(exported).toContain("Button");
		expect(exported).toContain("SidebarMenuSubButton");
		expect(exported).toContain("PricingCompact");
		expect(exported).not.toContain("WCAG_AA");
		expect(exported.length).toBeGreaterThan(100);
	});

	it("keeps the internal-parts allowlist honest", () => {
		const imported = collectUiImports(walk(DESIGN_DIR));
		for (const [name, host] of Object.entries(COMPOSED_INTERNALLY)) {
			expect(exported, `${name} is no longer exported`).toContain(name);
			expect(imported, `${host} must be on /design for ${name}`).toContain(
				host,
			);
		}
	});

	it("keeps the app-shell allowlist honest", () => {
		const imported = collectUiImports(walk(DESIGN_DIR));
		for (const [name, appFile] of Object.entries(SHOWN_IN_APP_SHELL)) {
			expect(exported, `${name} is no longer exported`).toContain(name);
			expect(imported, `${name} must not be demoed on /design`).not.toContain(
				name,
			);
			const shell = readFileSync(join(REPO_ROOT, appFile), "utf8");
			expect(shell, `${appFile} must render <${name} />`).toMatch(
				new RegExp(`<${name}[\\s/>]`),
			);
		}
	});

	it("counts the real app components the page renders", () => {
		const rendered = collectRenderedAppFiles(walk(DESIGN_DIR)).map((file) =>
			file.slice(SAAS_SRC.length + 1),
		);
		expect(rendered).toContain("modules/app/components/sidebar.tsx");
		expect(rendered).toContain("modules/app/components/org-switcher.tsx");
		expect(rendered).toContain("modules/auth/components/auth-sign-in.tsx");
	});

	it("imports every exported @fuutu/ui component", () => {
		const designFiles = walk(DESIGN_DIR);
		const imported = collectUiImports([
			...designFiles,
			...collectRenderedAppFiles(designFiles),
		]);
		const missing = exported.filter(
			(name) =>
				!imported.has(name) &&
				!(name in COMPOSED_INTERNALLY) &&
				!(name in SHOWN_IN_APP_SHELL),
		);
		expect(
			missing,
			`Missing on /design (apps/saas/src/modules/app/design-system): ${missing.join(", ")}`,
		).toEqual([]);
	});
});
