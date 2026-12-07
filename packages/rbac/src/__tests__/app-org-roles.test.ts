import { describe, expect, it } from "vitest";
import {
	createOrgRoleResolver,
	hasOrgPermission,
	ORG_ROLE_HIERARCHY,
	OrgAccessControl,
	orgCan,
	toOrgRole,
} from "../index";
import { CRUD_RESOURCES, crud } from "../permissions";
import { ORG_POLICY, PERMISSIONS } from "../policy";

const ALL_PERMISSIONS = [
	...CRUD_RESOURCES.flatMap((resource) => crud(resource)),
	PERMISSIONS.USE_AI,
	PERMISSIONS.INVITE_MEMBER,
	PERMISSIONS.REMOVE_MEMBER,
	...Object.values(PERMISSIONS.ORG_SETTINGS),
];

const legacyAC = new OrgAccessControl(ORG_POLICY);

describe("orgCan — same answers as the hierarchy check for kit roles", () => {
	const roles = [
		...ORG_ROLE_HIERARCHY,
		"admin,member",
		"member,owner",
		" admin ",
		"unknown",
	];
	it.each(roles)("role %j", (role) => {
		for (const permission of ALL_PERMISSIONS) {
			expect(orgCan(role, permission), `${role} ${permission}`).toBe(
				hasOrgPermission(legacyAC, toOrgRole(role), permission),
			);
		}
	});
});

it("fails closed without a role", () => {
	expect(orgCan("", PERMISSIONS.CHAT.VIEW)).toBe(false);
	expect(orgCan(undefined, PERMISSIONS.CHAT.VIEW)).toBe(false);
});

describe("app org roles (additive)", () => {
	// The recipe's example: billing staff read the org's billing and credits.
	const resolver = createOrgRoleResolver({
		billing: {
			base: "member",
			grants: [
				PERMISSIONS.ORG_SETTINGS.BILLING,
				PERMISSIONS.PAYMENT.VIEW,
				PERMISSIONS.ORG_SETTINGS.CREDITS,
				PERMISSIONS.CREDIT.VIEW,
			],
		},
	});

	it("holds its base role's permissions plus its grants", () => {
		expect(resolver.can("billing", PERMISSIONS.CHAT.CREATE)).toBe(true);
		expect(resolver.can("billing", PERMISSIONS.PAYMENT.VIEW)).toBe(true);
		expect(resolver.can("billing", PERMISSIONS.ORG_SETTINGS.BILLING)).toBe(
			true,
		);
		expect(resolver.can("billing", PERMISSIONS.PAYMENT.CREATE)).toBe(false);
		expect(resolver.can("billing", PERMISSIONS.ORG_SETTINGS.GENERAL)).toBe(
			false,
		);
	});

	it("ranks as its base role (role-change rules)", () => {
		expect(resolver.rank("billing")).toBe("member");
		expect(resolver.rank("billing,admin")).toBe("admin");
	});

	it("ignores prototype names", () => {
		expect(resolver.can("constructor", PERMISSIONS.ORG_SETTINGS.BILLING)).toBe(
			false,
		);
		expect(resolver.rank("__proto__")).toBe("member");
	});

	it("leaves kit roles and unknown roles as before", () => {
		expect(resolver.can("member", PERMISSIONS.PAYMENT.VIEW)).toBe(
			orgCan("member", PERMISSIONS.PAYMENT.VIEW),
		);
		expect(resolver.can("nobody", PERMISSIONS.ORG_SETTINGS.BILLING)).toBe(
			false,
		);
		expect(resolver.roleNames()).toEqual(["billing"]);
	});

	it("refuses an app role that reuses a kit role name", () => {
		expect(() =>
			createOrgRoleResolver({
				admin: { base: "member", grants: [PERMISSIONS.ORGANIZATION.DELETE] },
			}),
		).toThrow(/admin/);
	});

	it("refuses an unknown base role", () => {
		expect(() =>
			createOrgRoleResolver({
				auditor: { base: "root" as never, grants: [] },
			}),
		).toThrow(/auditor/);
	});
});

describe("assigning org roles (no escalation through app roles)", () => {
	const resolver = createOrgRoleResolver({
		billing: {
			base: "member",
			grants: [PERMISSIONS.ORG_SETTINGS.BILLING, PERMISSIONS.PAYMENT.VIEW],
		},
		// A member-based role carrying an owner-only permission.
		closer: { base: "member", grants: [PERMISSIONS.ORGANIZATION.DELETE] },
		lead: { base: "admin", grants: [] },
	});

	it("knows kit and app role names, nothing else", () => {
		for (const name of ["owner", "admin", "member", "billing", "lead"]) {
			expect(resolver.isRoleName(name), name).toBe(true);
		}
		for (const name of ["", "root", "constructor", "admin,member"]) {
			expect(resolver.isRoleName(name), name).toBe(false);
		}
	});

	it("an admin may assign app roles it covers, at or below its rank", () => {
		expect(resolver.canAssign("admin", null, "billing")).toBe(true);
		expect(resolver.canAssign("admin", null, "lead")).toBe(true);
		expect(resolver.canAssign("admin", "member", "billing")).toBe(true);
	});

	it("an admin may not hand out a grant it does not hold", () => {
		expect(resolver.canAssign("admin", null, "closer")).toBe(false);
		expect(resolver.canAssign("owner", null, "closer")).toBe(true);
	});

	it("an admin may not change a member whose role grants more than it holds", () => {
		expect(resolver.canAssign("admin", "closer", "member")).toBe(false);
		expect(resolver.canAssign("owner", "closer", "member")).toBe(true);
	});

	it("keeps the kit rank rules for app roles", () => {
		// admin may not touch another admin-ranked member
		expect(resolver.canAssign("admin", "lead", "member")).toBe(false);
		expect(resolver.canAssign("billing", "member", "member")).toBe(false);
		expect(resolver.canAssign("lead", null, "owner")).toBe(false);
	});

	it("covers: the actor holds every grant of a role", () => {
		expect(resolver.covers("admin", "billing")).toBe(true);
		expect(resolver.covers("admin", "closer")).toBe(false);
		expect(resolver.covers("owner", "closer")).toBe(true);
		expect(resolver.covers("member", "admin")).toBe(true);
	});

	it("canRemove: never an owner; below owner only a lower rank the actor covers", () => {
		expect(resolver.canRemove("owner", "owner")).toBe(false);
		expect(resolver.canRemove("admin", "admin,owner")).toBe(false);
		expect(resolver.canRemove("owner", "admin")).toBe(true);
		expect(resolver.canRemove("owner", "closer")).toBe(true);
		expect(resolver.canRemove("admin", "member")).toBe(true);
		expect(resolver.canRemove("admin", "billing")).toBe(true);
		expect(resolver.canRemove("admin", "admin")).toBe(false);
		expect(resolver.canRemove("admin", "lead")).toBe(false);
		expect(resolver.canRemove("admin", "closer")).toBe(false);
		expect(resolver.canRemove("billing", "member")).toBe(false);
	});

	it("refuses unknown role names", () => {
		expect(resolver.canAssign("owner", null, "root")).toBe(false);
		expect(resolver.canAssign("owner", null, "admin,owner")).toBe(false);
	});

	it("lists the roles an actor may assign, kit roles first (highest first)", () => {
		expect(resolver.assignable("owner")).toEqual([
			"owner",
			"admin",
			"member",
			"billing",
			"closer",
			"lead",
		]);
		expect(resolver.assignable("admin")).toEqual([
			"admin",
			"member",
			"billing",
			"lead",
		]);
		expect(resolver.assignable("admin", "lead")).toEqual([]);
	});

	it("without app roles the kit rules are unchanged", () => {
		const kit = createOrgRoleResolver({});
		expect(kit.assignable("owner")).toEqual(["owner", "admin", "member"]);
		expect(kit.assignable("admin")).toEqual(["admin", "member"]);
		expect(kit.canAssign("admin", "admin", "member")).toBe(false);
		expect(kit.canAssign("admin", "owner", "member")).toBe(false);
		expect(kit.canAssign("admin", null, "owner")).toBe(false);
		expect(kit.canAssign("member", null, "member")).toBe(true);
	});
});
