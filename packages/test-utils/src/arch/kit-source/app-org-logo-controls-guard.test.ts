import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Logo upload/remove needs ORGANIZATION.UPDATE; the `sr-only` file input must not render for plain members either.

const UPLOAD = readFileSync(
	join(
		import.meta.dirname,
		"../../../../../apps/saas/src/modules/app/organizations/components/org-logo-upload.tsx",
	),
	"utf8",
);

describe("org logo permission gating", () => {
	it("checks PERMISSIONS.ORGANIZATION.UPDATE with hasOrgPermission", () => {
		expect(UPLOAD).toContain("hasOrgPermission(");
		expect(UPLOAD).toContain("PERMISSIONS.ORGANIZATION.UPDATE");
	});

	it("renders the file input only behind the permission flag", () => {
		const input = UPLOAD.indexOf('type="file"');
		expect(input).toBeGreaterThan(-1);
		const before = UPLOAD.slice(0, input);
		const opening = before.lastIndexOf("<input");
		expect(before.slice(0, opening)).toMatch(/\{canEdit\s*&&\s*\(\s*$/);
	});

	it("refuses an upload or removal without the permission", () => {
		expect(UPLOAD).toMatch(/handleUpload[\s\S]*?if \(!canEdit[^)]*\) return/);
		expect(UPLOAD).toMatch(/handleRemove[\s\S]*?if \(!canEdit[^)]*\) return/);
	});
});
