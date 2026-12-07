import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every `/api/*` request goes through the Hono catch-all: a more specific Next route would silently bypass
 * its middleware (CSRF origin guard, CORS, request log).
 */

const REPO_ROOT = join(import.meta.dirname, "../../../../");
const API_DIR = join(REPO_ROOT, "apps", "saas", "src", "app", "api");

function routeFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((entry) => {
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) return routeFiles(path);
		return /^route\.(ts|tsx)$/.test(entry) ? [path] : [];
	});
}

describe("single API entry guard", () => {
	it("apps/saas/src/app/api only contains the Hono catch-all route", () => {
		const routes = routeFiles(API_DIR).map((f) => relative(API_DIR, f));
		expect(routes).toEqual(["[[...rest]]/route.ts"]);
	});
});
