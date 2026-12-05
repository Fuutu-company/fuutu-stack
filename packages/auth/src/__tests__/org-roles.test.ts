import { PERMISSIONS } from "@fuutu/rbac";
import {
	defaultRoles,
	defaultStatements,
} from "better-auth/plugins/organization/access";
import { describe, expect, it } from "vitest";
import { betterAuthOrgAccess } from "../org-access-control";

/**
 * Better Auth checks its own org endpoints (invite, role change, remove,
 * leave) against `roles` and rejects role names it does not know
 * (ROLE_NOT_FOUND). App roles (`appOrgRoles`) must reach it — with the
 * Better Auth statements their grants imply — or they can be neither
 * assigned nor used there.
 */
describe("betterAuthOrgAccess", () => {
	it("changes nothing without app roles (Better Auth defaults stay)", () => {
		expect(betterAuthOrgAccess({})).toBeUndefined();
	});

	it("keeps the kit roles exactly as Better Auth defines them", () => {
		const access = betterAuthOrgAccess({
			billing: { base: "member", grants: [PERMISSIONS.PAYMENT.VIEW] },
		});
		expect(access?.ac.statements).toEqual(defaultStatements);
		for (const name of ["owner", "admin", "member"] as const) {
			expect(access?.roles[name]).toBe(defaultRoles[name]);
		}
	});

	it("gives an app role its base role's statements", () => {
		const access = betterAuthOrgAccess({
			lead: { base: "admin", grants: [] },
		});
		expect(access?.roles.lead?.statements).toEqual(
			defaultRoles.admin.statements,
		);
	});

	it("adds the statements an app role's grants imply", () => {
		const access = betterAuthOrgAccess({
			recruiter: {
				base: "member",
				grants: [PERMISSIONS.INVITE_MEMBER, PERMISSIONS.REMOVE_MEMBER],
			},
		});
		const role = access?.roles.recruiter;
		expect(role?.authorize({ invitation: ["create", "cancel"] }).success).toBe(
			true,
		);
		expect(role?.authorize({ member: ["delete"] }).success).toBe(true);
		expect(role?.authorize({ organization: ["update"] }).success).toBe(false);
		expect(role?.authorize({ organization: ["delete"] }).success).toBe(false);
	});
});
