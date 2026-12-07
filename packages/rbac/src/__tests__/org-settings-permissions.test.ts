import { describe, expect, it } from "vitest";
import { ORG_ROLE_HIERARCHY, orgCan } from "../index";
import { PERMISSIONS } from "../policy";

const SECTION_PERMISSIONS = Object.values(PERMISSIONS.ORG_SETTINGS);

describe("ORG_SETTINGS section permissions", () => {
	it("defines one view permission per admin settings section", () => {
		expect(PERMISSIONS.ORG_SETTINGS).toEqual({
			GENERAL: "view:org-settings-general",
			MEMBERS: "view:org-settings-members",
			BILLING: "view:org-settings-billing",
			CREDITS: "view:org-settings-credits",
			API_KEYS: "view:org-settings-api-keys",
			WEBHOOKS: "view:org-settings-webhooks",
		});
	});

	it("member holds none of them", () => {
		for (const permission of SECTION_PERMISSIONS) {
			expect(orgCan("member", permission)).toBe(false);
		}
	});

	it("admin and owner hold all of them", () => {
		for (const role of ["admin", "owner"] as const) {
			for (const permission of SECTION_PERMISSIONS) {
				expect(orgCan(role, permission)).toBe(true);
			}
		}
	});
});

describe("orgCan", () => {
	it("reads Better Auth role strings like toOrgRole (comma-joined, unknown)", () => {
		expect(orgCan("admin,member", PERMISSIONS.ORG_SETTINGS.GENERAL)).toBe(true);
		expect(orgCan("unknown", PERMISSIONS.ORG_SETTINGS.GENERAL)).toBe(false);
		expect(orgCan(undefined, PERMISSIONS.ORGANIZATION.VIEW)).toBe(false);
		expect(orgCan(null, PERMISSIONS.ORGANIZATION.VIEW)).toBe(false);
	});

	it("matches the hierarchy check for every kit role", () => {
		for (const role of ORG_ROLE_HIERARCHY) {
			expect(orgCan(role, PERMISSIONS.ORGANIZATION.DELETE)).toBe(
				role === "owner",
			);
		}
	});
});
