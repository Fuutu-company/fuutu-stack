import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard (owner review K13): every Next app keeps its dev server's
 * `performance.timeOrigin` on the wall clock. Without it, a dev server that
 * ran across a laptop sleep sends React a time origin hours in the past, and
 * every route that throws `notFound()` / `redirect()` logs "Failed to
 * execute 'measure' on 'Performance': … cannot have a negative time stamp"
 * in the browser (vercel/next.js#86060) — see `@fuutu/utils/dev-clock`.
 */
const REPO_ROOT = join(import.meta.dirname, "../../../../");
const APPS = ["saas", "marketing", "docs"];

describe("dev clock guard", () => {
	for (const app of APPS) {
		it(`${app} aligns the time origin in development, inside register()`, () => {
			const file = join(REPO_ROOT, "apps", app, "src", "instrumentation.ts");
			expect(existsSync(file), file).toBe(true);
			const source = readFileSync(file, "utf8");
			const register = source.slice(
				source.indexOf("export async function register()"),
			);
			expect(register).toMatch(
				/if \(env\.NODE_ENV === "development"\) \{[\s\S]*?alignTimeOriginWithWallClock\(\);/,
			);
			expect(register).toContain(
				'await import(\n\t\t\t"@fuutu/utils/dev-clock"',
			);
		});
	}
});
