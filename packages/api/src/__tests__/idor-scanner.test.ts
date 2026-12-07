/**
 * Static IDOR scan: fails when a procedure takes `organizationId` from its input without
 * `requireOrgPermissionAccess(` or an `authProcedure({ org })` guard.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const API_MODULES_DIR = join(__dirname, "..", "modules");

function findTsFiles(dir: string): string[] {
	const results: string[] = [];
	for (const entry of readdirSync(dir)) {
		const fullPath = join(dir, entry);
		const stat = statSync(fullPath);
		if (stat.isDirectory()) {
			results.push(...findTsFiles(fullPath));
		} else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
			results.push(fullPath);
		}
	}
	return results;
}

function isProcedureFile(content: string): boolean {
	return (
		content.includes("Procedure") &&
		(content.includes(".handler(") || content.includes(".input("))
	);
}

function acceptsOrganizationIdFromInput(content: string): boolean {
	// `organizationId: z.…` or a shared named validator.
	return /organizationId\s*:\s*(?:z\.|[A-Za-z_$][\w$]*Schema\b)/.test(content);
}

// `optional: true` still guards: a present `organizationId` gets the full membership check.
function callsRequireOrgPermissionAccess(content: string): boolean {
	return (
		content.includes("requireOrgPermissionAccess(") ||
		/authProcedure\s*\(\s*\{[\s\S]*?org\s*:/.test(content)
	);
}

function usesAdminProcedure(content: string): boolean {
	return /\b(?:adminProcedure|systemAdminProcedure)\b/.test(content);
}

function handlerOnlyUsesContextUserId(content: string): boolean {
	// A substring scan of the handler body also catches nested destructures a regex would miss.
	const idx = content.indexOf(".handler(");
	if (idx === -1) return false;
	const handlerBody = content.slice(idx);
	if (handlerBody.includes("input.organizationId")) return false;
	// `const { organizationId } = input` is a use too.
	return !/\{[^}]*\borganizationId\b[^}]*\}\s*=\s*input\b/.test(handlerBody);
}

describe("handlerOnlyUsesContextUserId detection", () => {
	const wrap = (handlerBody: string) =>
		`export const proc = protectedProcedure.input(z.object({ organizationId: z.string() })).handler(async ({ input, context }) => { ${handlerBody} });`;

	it("detects direct input.organizationId usage", () => {
		expect(
			handlerOnlyUsesContextUserId(wrap("return input.organizationId;")),
		).toBe(false);
	});

	it("detects destructured organizationId from input", () => {
		expect(
			handlerOnlyUsesContextUserId(
				wrap(
					"const { id, organizationId, ...data } = input; return organizationId;",
				),
			),
		).toBe(false);
	});

	it("detects renamed destructure of organizationId", () => {
		expect(
			handlerOnlyUsesContextUserId(
				wrap("const { organizationId: orgId } = input; return orgId;"),
			),
		).toBe(false);
	});

	it("returns true when the handler ignores orgId", () => {
		expect(handlerOnlyUsesContextUserId(wrap("return context.user.id;"))).toBe(
			true,
		);
	});

	it("returns true when destructuring omits organizationId", () => {
		expect(
			handlerOnlyUsesContextUserId(wrap("const { id } = input; return id;")),
		).toBe(true);
	});
});

describe("organizationId input and admin guard detection", () => {
	it("sees organizationId validated by a named schema", () => {
		expect(
			acceptsOrganizationIdFromInput(
				"z.object({ organizationId: organizationIdSchema })",
			),
		).toBe(true);
		expect(
			acceptsOrganizationIdFromInput(
				"z.object({ organizationId: adminIdSchema.optional() })",
			),
		).toBe(true);
	});

	it("ignores organizationId that is not an input schema field", () => {
		expect(
			acceptsOrganizationIdFromInput("payload: { organizationId: input.id }"),
		).toBe(false);
	});

	it("accepts systemAdminProcedure as a global admin guard", () => {
		expect(
			usesAdminProcedure(
				"export const p = systemAdminProcedure(PERMISSIONS.ADMIN_ORGANIZATION.VIEW)",
			),
		).toBe(true);
	});
});

describe("IDOR Scanner — all API procedures", () => {
	const procedureFiles = findTsFiles(API_MODULES_DIR).filter((f) => {
		const content = readFileSync(f, "utf-8");
		return isProcedureFile(content);
	});

	if (procedureFiles.length === 0) {
		it("should find at least one procedure file", () => {
			expect(procedureFiles.length).toBeGreaterThan(0);
		});
		return;
	}

	for (const filePath of procedureFiles) {
		const relPath = relative(API_MODULES_DIR, filePath);
		const content = readFileSync(filePath, "utf-8");
		const hasOrgIdInput = acceptsOrganizationIdFromInput(content);
		const hasOrgAccessGuard = callsRequireOrgPermissionAccess(content);
		const isAdminProcedure = usesAdminProcedure(content);
		const handlerIgnoresOrgId = handlerOnlyUsesContextUserId(content);

		if (!hasOrgIdInput) continue;

		const isProtected =
			hasOrgAccessGuard || isAdminProcedure || handlerIgnoresOrgId;

		it(`${relPath}: organizationId from input must be guarded by requireOrgPermissionAccess or authProcedure({ org })`, () => {
			if (!isProtected) {
				const reasons: string[] = [];
				if (!hasOrgAccessGuard)
					reasons.push(
						"no requireOrgPermissionAccess() call or authProcedure({ org }) guard found",
					);
				if (!isAdminProcedure) reasons.push("not using adminProcedure");
				if (!handlerIgnoresOrgId)
					reasons.push("handler uses input.organizationId without guard");

				throw new Error(
					`IDOR VULNERABILITY: ${relPath} accepts organizationId from client input but has no authorization guard.\n` +
						`  Issues: ${reasons.join(", ")}\n` +
						"  Fix: Call requireOrgPermissionAccess(input.organizationId, context.user.id, PERMISSIONS.X.Y, context) or declare authProcedure({ org: ... }) before using input.organizationId in a DB query.\n" +
						"  See: packages/api/src/modules/api-keys/procedures/list.ts for the correct pattern.",
				);
			}
		});
	}
});
