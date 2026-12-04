import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Regression: the SaaS root layout rendered `<Toaster />` and the wrapper
 * defaulted to `theme="system"`, so toasts followed the OS (black in a light
 * app on a dark-mode machine) instead of the app's next-themes class. The
 * layout now renders `AppToaster`, which passes next-themes' `resolvedTheme`.
 */

const REPO = join(import.meta.dirname, "../../../..");
const SAAS = join(REPO, "apps/saas");

type Element = { type: unknown; props: Record<string, unknown> };
const h = vi.hoisted(() => {
	const { join } = require("node:path") as typeof import("node:path");
	const dep = (name: string) =>
		join(__dirname, "../../../../apps/saas/node_modules", name);
	return { dep, theme: { resolvedTheme: undefined as string | undefined } };
});

const MockToaster = () => null;
vi.mock(h.dep("next-themes"), () => ({ useTheme: () => h.theme }));
vi.mock(h.dep("@fuutu/ui"), () => ({ Toaster: MockToaster }));

// Non-literal path: the component is `.tsx` this package's tsc must not follow.
const { AppToaster } = (await import(
	/* @vite-ignore */ join(SAAS, "src/modules/shared/components/app-toaster.tsx")
)) as { AppToaster: () => Element };

describe("AppToaster", () => {
	it.each([
		["dark", "dark"],
		["light", "light"],
		[undefined, "light"],
	])("resolvedTheme %s → Toaster theme %s", (resolved, expected) => {
		h.theme.resolvedTheme = resolved;
		const element = AppToaster();
		expect(element.type).toBe(MockToaster);
		expect(element.props.theme).toBe(expected);
	});
});

function sourceFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		if (entry === "node_modules" || entry.startsWith(".")) continue;
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) sourceFiles(path, out);
		else if (/\.tsx$/.test(entry)) out.push(path);
	}
	return out;
}

describe("Toaster wiring", () => {
	it("the SaaS root layout mounts the themed AppToaster", () => {
		const layout = readFileSync(join(SAAS, "src/app/layout.tsx"), "utf8");
		expect(layout).toContain("<AppToaster />");
		expect(layout).not.toMatch(/<Toaster\b/);
	});

	it("no app renders the bare Toaster outside its themed wrapper", () => {
		const offenders = ["saas", "marketing", "docs"].flatMap((app) =>
			sourceFiles(join(REPO, "apps", app, "src"))
				.filter((file) => !file.endsWith("app-toaster.tsx"))
				.filter((file) => /<Toaster\b/.test(readFileSync(file, "utf8")))
				.map((file) => file.slice(REPO.length + 1)),
		);
		expect(offenders).toEqual([]);
	});
});
