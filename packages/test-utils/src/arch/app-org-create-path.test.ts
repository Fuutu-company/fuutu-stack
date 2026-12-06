import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One create path for organizations in the SaaS UI: every entry point
 * (dialog, `/organizations`, onboarding, personal home) goes through
 * `useCreateOrganization()`, which checks the slug, uploads the logo,
 * refreshes Better Auth's client state and lands in the new org. A direct
 * `orpc.organizations.create` call elsewhere skips that and brings back
 * the stale switcher.
 */

const SAAS_SRC = join(import.meta.dirname, "../../../../apps/saas/src");
const ALLOWED = new Set([
	"modules/app/organizations/use-create-organization.ts",
]);
const CREATE_CALL = /orpc\.organizations\.create\b/;

function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return sourceFiles(path);
		return /\.(ts|tsx)$/.test(name) ? [path] : [];
	});
}

describe("organization create path", () => {
	it("calls organizations.create only from useCreateOrganization", () => {
		const offenders = sourceFiles(SAAS_SRC)
			.map((file) => relative(SAAS_SRC, file))
			.filter((file) => !ALLOWED.has(file))
			.filter((file) =>
				CREATE_CALL.test(readFileSync(join(SAAS_SRC, file), "utf8")),
			);
		expect(offenders).toEqual([]);
	});

	it("the hook still makes the call (the guard is not vacuous)", () => {
		for (const file of ALLOWED) {
			expect(readFileSync(join(SAAS_SRC, file), "utf8")).toMatch(CREATE_CALL);
		}
	});
});
