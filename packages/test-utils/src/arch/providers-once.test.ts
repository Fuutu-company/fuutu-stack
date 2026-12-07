import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// A second `<Providers>` in a nested layout creates a second QueryClient with its own cache.

const ROOT = join(import.meta.dirname, "../../../..");

function providerLayouts(app: string): string[] {
	const base = join(ROOT, "apps", app, "src/app");
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) walk(path);
			else if (
				entry.name === "layout.tsx" &&
				/<Providers[\s>]/.test(readFileSync(path, "utf8"))
			) {
				found.push(relative(base, dirname(path)));
			}
		}
	};
	walk(base);
	return found;
}

describe("client providers", () => {
	for (const app of ["saas", "marketing", "docs"]) {
		it(`${app}: no layout mounts <Providers> inside another that does`, () => {
			const layouts = providerLayouts(app);
			const nested = layouts.filter((dir) =>
				layouts.some(
					(other) =>
						other !== dir && (other === "" || dir.startsWith(`${other}/`)),
				),
			);
			expect(nested).toEqual([]);
		});
	}
});
