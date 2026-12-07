import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Webhook mutations need the org admin tier: the list UI gates each control with `hasOrgPermission`.

const LIST = readFileSync(
	join(
		import.meta.dirname,
		"../../../../../apps/saas/src/modules/app/webhooks/components/webhook-list.tsx",
	),
	"utf8",
);

describe("webhook list permission gating", () => {
	it.each(["WEBHOOK.CREATE", "WEBHOOK.UPDATE", "WEBHOOK.DELETE"])(
		"checks PERMISSIONS.%s with hasOrgPermission",
		(permission) => {
			expect(LIST).toContain("hasOrgPermission(");
			expect(LIST).toContain(`PERMISSIONS.${permission}`);
		},
	);

	it("resolves the role through useOrgRole", () => {
		expect(LIST).toContain("useOrgRole(slug)");
	});

	it("renders each control only behind its permission flag", () => {
		expect(LIST).toMatch(/canCreate\s*&&/);
		expect(LIST).toMatch(/canUpdate\s*&&/);
		expect(LIST).toMatch(/canDelete\s*&&/);
	});
});
