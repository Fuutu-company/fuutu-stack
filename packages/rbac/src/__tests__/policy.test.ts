import { describe, expect, it } from "vitest";
import {
	hasOrgPermission,
	hasSystemPermission,
	ORG_ROLE_HIERARCHY,
	OrgAccessControl,
	SYSTEM_ROLE_HIERARCHY,
	SystemAccessControl,
} from "../index";
import { ORG_POLICY, PERMISSIONS, SYSTEM_POLICY } from "../policy";

describe("immutability", () => {
	it("freezes the role hierarchies", () => {
		expect(Object.isFrozen(SYSTEM_ROLE_HIERARCHY)).toBe(true);
		expect(Object.isFrozen(ORG_ROLE_HIERARCHY)).toBe(true);
	});

	it("freezes SYSTEM_POLICY and its role arrays", () => {
		expect(Object.isFrozen(SYSTEM_POLICY)).toBe(true);
		expect(Object.isFrozen(SYSTEM_POLICY.user)).toBe(true);
		expect(Object.isFrozen(SYSTEM_POLICY.admin)).toBe(true);
	});

	it("freezes ORG_POLICY and its role arrays", () => {
		expect(Object.isFrozen(ORG_POLICY)).toBe(true);
		expect(Object.isFrozen(ORG_POLICY.member)).toBe(true);
		expect(Object.isFrozen(ORG_POLICY.admin)).toBe(true);
		expect(Object.isFrozen(ORG_POLICY.owner)).toBe(true);
	});

	it("throws on mutation attempts to frozen structures", () => {
		const user = SYSTEM_POLICY.user as unknown as string[];
		const admin = ORG_POLICY.admin as unknown as string[];
		expect(() => user.push("update:user")).toThrow(TypeError);
		expect(() => admin.push("delete:organization")).toThrow(TypeError);
	});
});

describe("SYSTEM_POLICY", () => {
	const ac = new SystemAccessControl(SYSTEM_POLICY);

	it("user can view api-keys", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.API_KEY.VIEW)).toBe(
			true,
		);
	});
	it("user cannot view admin", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.VIEW_ADMIN)).toBe(false);
	});
	it("admin can view admin", () => {
		expect(hasSystemPermission(ac, "admin", PERMISSIONS.VIEW_ADMIN)).toBe(true);
	});
	it("admin inherits user permissions", () => {
		expect(hasSystemPermission(ac, "admin", PERMISSIONS.API_KEY.VIEW)).toBe(
			true,
		);
	});
	it("user can use ai", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.USE_AI)).toBe(true);
	});
	it("user can create organizations", () => {
		expect(
			hasSystemPermission(ac, "user", PERMISSIONS.ORGANIZATION.CREATE),
		).toBe(true);
	});
	it("admin can manage users", () => {
		expect(hasSystemPermission(ac, "admin", PERMISSIONS.USER.VIEW)).toBe(true);
	});
	it("admin can view audit logs", () => {
		expect(hasSystemPermission(ac, "admin", PERMISSIONS.AUDIT_LOG.VIEW)).toBe(
			true,
		);
	});
	it("user cannot manage users", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.USER.VIEW)).toBe(false);
	});
	it("user can view organizations", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.ORGANIZATION.VIEW)).toBe(
			true,
		);
	});
	it("user cannot update organizations (org-level decision)", () => {
		expect(
			hasSystemPermission(ac, "user", PERMISSIONS.ORGANIZATION.UPDATE),
		).toBe(false);
	});
	it("user cannot delete organizations (org-level decision)", () => {
		expect(
			hasSystemPermission(ac, "user", PERMISSIONS.ORGANIZATION.DELETE),
		).toBe(false);
	});
	it("user can view notifications", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.NOTIFICATION.VIEW)).toBe(
			true,
		);
	});
	it("user can update notifications (mark as read)", () => {
		expect(
			hasSystemPermission(ac, "user", PERMISSIONS.NOTIFICATION.UPDATE),
		).toBe(true);
	});
	it("user cannot create notifications (system-generated)", () => {
		expect(
			hasSystemPermission(ac, "user", PERMISSIONS.NOTIFICATION.CREATE),
		).toBe(false);
	});
	it("user can view credits", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.CREDIT.VIEW)).toBe(true);
	});
	it("user cannot create credits (purchased, not created)", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.CREDIT.CREATE)).toBe(
			false,
		);
	});
	it("user can view activity", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.ACTIVITY.VIEW)).toBe(
			true,
		);
	});
	it("user cannot create activity (system-generated)", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.ACTIVITY.CREATE)).toBe(
			false,
		);
	});
	it("user has no webhook permissions (webhooks are org-only)", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.WEBHOOK.VIEW)).toBe(
			false,
		);
		expect(hasSystemPermission(ac, "user", PERMISSIONS.WEBHOOK.CREATE)).toBe(
			false,
		);
	});
	it("user can view payments", () => {
		expect(hasSystemPermission(ac, "user", PERMISSIONS.PAYMENT.VIEW)).toBe(
			true,
		);
	});
});

describe("ORG_POLICY", () => {
	const ac = new OrgAccessControl(ORG_POLICY);

	it("only admins and owners manage member credit allocation (CREDIT.UPDATE)", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.CREDIT.UPDATE)).toBe(
			false,
		);
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.CREDIT.UPDATE)).toBe(true);
		expect(hasOrgPermission(ac, "owner", PERMISSIONS.CREDIT.UPDATE)).toBe(true);
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.CREDIT.VIEW)).toBe(true);
	});
	it("member can view organization", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.ORGANIZATION.VIEW)).toBe(
			true,
		);
	});
	it("member cannot invite to organization", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.INVITE_MEMBER)).toBe(
			false,
		);
	});
	it("admin can invite to organization", () => {
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.INVITE_MEMBER)).toBe(true);
	});
	it("admin can remove from organization", () => {
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.REMOVE_MEMBER)).toBe(true);
	});
	it("admin can update organization", () => {
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.ORGANIZATION.UPDATE)).toBe(
			true,
		);
	});
	it("admin cannot delete organization", () => {
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.ORGANIZATION.DELETE)).toBe(
			false,
		);
	});
	it("owner can delete organization", () => {
		expect(hasOrgPermission(ac, "owner", PERMISSIONS.ORGANIZATION.DELETE)).toBe(
			true,
		);
	});
	it("owner can manage billing via inherited admin payment permissions", () => {
		expect(hasOrgPermission(ac, "owner", PERMISSIONS.PAYMENT.UPDATE)).toBe(
			true,
		);
	});
	it("owner inherits admin permissions", () => {
		expect(hasOrgPermission(ac, "owner", PERMISSIONS.INVITE_MEMBER)).toBe(true);
	});

	// Owner decision 2026-12-06: a member uses the org's features and never
	// configures the org — org API keys are an admin-tier setting.
	it("member holds no api-key permission; admins manage org keys", () => {
		for (const action of ["VIEW", "CREATE", "UPDATE", "DELETE"] as const) {
			expect(hasOrgPermission(ac, "member", PERMISSIONS.API_KEY[action])).toBe(
				false,
			);
			expect(hasOrgPermission(ac, "admin", PERMISSIONS.API_KEY[action])).toBe(
				true,
			);
			expect(hasOrgPermission(ac, "owner", PERMISSIONS.API_KEY[action])).toBe(
				true,
			);
		}
	});
	// Revoking any org key (an admin's included) is admin-only; a member
	// revokes the keys they created through the creator check in the procedure.
	it("member cannot delete org api-keys", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.API_KEY.DELETE)).toBe(
			false,
		);
	});
	it("admin and owner can delete org api-keys", () => {
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.API_KEY.DELETE)).toBe(
			true,
		);
		expect(hasOrgPermission(ac, "owner", PERMISSIONS.API_KEY.DELETE)).toBe(
			true,
		);
	});
	// A webhook keeps receiving org events after its creator leaves —
	// admins and owners see and manage them; members see none (endpoint
	// URLs and delivery logs are the org's integration secrets).
	it("member cannot view, create, update or delete webhooks", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.WEBHOOK.VIEW)).toBe(
			false,
		);
		expect(hasOrgPermission(ac, "member", PERMISSIONS.WEBHOOK.CREATE)).toBe(
			false,
		);
		expect(hasOrgPermission(ac, "member", PERMISSIONS.WEBHOOK.UPDATE)).toBe(
			false,
		);
		expect(hasOrgPermission(ac, "member", PERMISSIONS.WEBHOOK.DELETE)).toBe(
			false,
		);
	});
	it("admin and owner manage webhooks", () => {
		for (const role of ["admin", "owner"] as const) {
			expect(hasOrgPermission(ac, role, PERMISSIONS.WEBHOOK.VIEW)).toBe(true);
			expect(hasOrgPermission(ac, role, PERMISSIONS.WEBHOOK.CREATE)).toBe(true);
			expect(hasOrgPermission(ac, role, PERMISSIONS.WEBHOOK.UPDATE)).toBe(true);
			expect(hasOrgPermission(ac, role, PERMISSIONS.WEBHOOK.DELETE)).toBe(true);
		}
	});
	it("member has full CRUD on chat", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.CHAT.VIEW)).toBe(true);
		expect(hasOrgPermission(ac, "member", PERMISSIONS.CHAT.CREATE)).toBe(true);
		expect(hasOrgPermission(ac, "member", PERMISSIONS.CHAT.DELETE)).toBe(true);
	});
	it("member has full CRUD on crm", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.CRM.VIEW)).toBe(true);
		expect(hasOrgPermission(ac, "member", PERMISSIONS.CRM.CREATE)).toBe(true);
		expect(hasOrgPermission(ac, "member", PERMISSIONS.CRM.DELETE)).toBe(true);
	});
	it("member has full CRUD on storage", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.STORAGE.VIEW)).toBe(true);
		expect(hasOrgPermission(ac, "member", PERMISSIONS.STORAGE.DELETE)).toBe(
			true,
		);
	});
	it("member cannot read the org's credits (admin tier)", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.CREDIT.VIEW)).toBe(false);
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.CREDIT.VIEW)).toBe(true);
	});
	it("member can view activity", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.ACTIVITY.VIEW)).toBe(
			true,
		);
	});
	it("member cannot view the org's payments (plan, invoices)", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.PAYMENT.VIEW)).toBe(
			false,
		);
	});
	it("admin and owner view the org's payments", () => {
		for (const role of ["admin", "owner"] as const) {
			expect(hasOrgPermission(ac, role, PERMISSIONS.PAYMENT.VIEW)).toBe(true);
		}
	});
	it("member cannot update organization (admin-only)", () => {
		expect(
			hasOrgPermission(ac, "member", PERMISSIONS.ORGANIZATION.UPDATE),
		).toBe(false);
	});
	it("admin can create payments (checkouts)", () => {
		expect(hasOrgPermission(ac, "admin", PERMISSIONS.PAYMENT.CREATE)).toBe(
			true,
		);
	});
	it("member cannot create payments", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.PAYMENT.CREATE)).toBe(
			false,
		);
	});
	// Notifications are user-scoped, not org-scoped — not in ORG_POLICY
	it("member has no notification permissions in org policy", () => {
		expect(hasOrgPermission(ac, "member", PERMISSIONS.NOTIFICATION.VIEW)).toBe(
			false,
		);
	});
});
