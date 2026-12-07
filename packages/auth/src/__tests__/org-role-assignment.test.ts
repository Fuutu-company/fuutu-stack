import { describe, expect, it, vi } from "vitest";
import { assertRoleAssignmentAllowed } from "../hooks/org-role-assignment";

// Literal permission strings: importing rbac in this factory would load the mocked module.
vi.mock("../../../rbac/src/app-org-roles", () => ({
	appOrgRoles: {
		manager: {
			base: "member",
			grants: ["update:organization", "invite:member"],
		},
		remover: { base: "member", grants: ["remove:member"] },
	},
}));

const MEMBERS: Record<string, { userId: string; role: string }> = {
	"m-owner": { userId: "owner-1", role: "owner" },
	"m-admin": { userId: "admin-1", role: "admin" },
	"m-manager": { userId: "manager-1", role: "manager" },
	"m-member": { userId: "member-1", role: "member" },
	"m-remover": { userId: "remover-1", role: "remover" },
	"m-admin2": { userId: "admin-2", role: "admin" },
	"m-owner2": { userId: "owner-2", role: "owner" },
};
const roleOfUser = (userId: string) =>
	Object.values(MEMBERS).find((m) => m.userId === userId)?.role ?? null;

function check(path: string, body: unknown, userId: string | null) {
	return assertRoleAssignmentAllowed({
		path,
		body,
		getSession: async () =>
			userId
				? { user: { id: userId }, session: { activeOrganizationId: "org-1" } }
				: null,
		roleOf: async (organizationId, id) =>
			organizationId === "org-1" ? roleOfUser(id) : null,
		findMember: async (memberId) => {
			const member = MEMBERS[memberId];
			return member ? { ...member, organizationId: "org-1" } : null;
		},
		findMemberByEmail: async (organizationId, email) => {
			const member = Object.values(MEMBERS).find(
				(m) => `${m.userId}@example.com` === email,
			);
			return member && organizationId === "org-1"
				? { ...member, organizationId }
				: null;
		},
		invitationOrgId: async (invitationId) =>
			invitationId === "inv-1" ? "org-1" : null,
	});
}

const UPDATE = "/organization/update-member-role";
const INVITE = "/organization/invite-member";
const REMOVE = "/organization/remove-member";
const CANCEL = "/organization/cancel-invitation";

describe("assertRoleAssignmentAllowed", () => {
	it("refuses a member-ranked custom role that makes itself admin", async () => {
		await expect(
			check(UPDATE, { memberId: "m-manager", role: "admin" }, "manager-1"),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("refuses a member-ranked custom role that promotes another member above its rank", async () => {
		await expect(
			check(UPDATE, { memberId: "m-member", role: "admin" }, "manager-1"),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("refuses a member-ranked custom role inviting an admin", async () => {
		await expect(
			check(INVITE, { email: "x@example.com", role: "admin" }, "manager-1"),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("refuses anyone changing their own role, owners included", async () => {
		await expect(
			check(UPDATE, { memberId: "m-owner", role: "admin" }, "owner-1"),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("refuses a role list instead of one role", async () => {
		await expect(
			check(
				UPDATE,
				{ memberId: "m-member", role: ["admin", "member"] },
				"owner-1",
			),
		).rejects.toMatchObject({ statusCode: 403 });
		await expect(
			check(
				INVITE,
				{ email: "x@example.com", role: "admin,member" },
				"owner-1",
			),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("lets owners and admins assign within their rank", async () => {
		await expect(
			check(UPDATE, { memberId: "m-member", role: "admin" }, "owner-1"),
		).resolves.toBeUndefined();
		await expect(
			check(UPDATE, { memberId: "m-member", role: "admin" }, "admin-1"),
		).resolves.toBeUndefined();
		await expect(
			check(INVITE, { email: "x@example.com", role: "member" }, "manager-1"),
		).resolves.toBeUndefined();
	});

	it("leaves other paths, no session and non-members to Better Auth", async () => {
		await expect(
			check("/organization/update", { role: "owner" }, "member-1"),
		).resolves.toBeUndefined();
		await expect(
			check(UPDATE, { memberId: "m-member", role: "owner" }, null),
		).resolves.toBeUndefined();
		await expect(
			check(UPDATE, { memberId: "m-member", role: "owner" }, "stranger"),
		).resolves.toBeUndefined();
	});

	it("refuses removing an owner, an equal rank or a higher rank", async () => {
		for (const [target, actor] of [
			["m-owner2", "owner-1"],
			["m-owner", "admin-1"],
			["m-admin2", "admin-1"],
			["m-admin", "remover-1"],
		] as const) {
			await expect(
				check(REMOVE, { memberIdOrEmail: target }, actor),
			).rejects.toMatchObject({ statusCode: 403 });
		}
		await expect(
			check(REMOVE, { memberIdOrEmail: "admin-1@example.com" }, "remover-1"),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("refuses removal without REMOVE_MEMBER", async () => {
		await expect(
			check(REMOVE, { memberIdOrEmail: "m-member" }, "manager-1"),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("lets owners and admins remove lower ranks", async () => {
		await expect(
			check(REMOVE, { memberIdOrEmail: "m-admin" }, "owner-1"),
		).resolves.toBeUndefined();
		await expect(
			check(REMOVE, { memberIdOrEmail: "member-1@example.com" }, "admin-1"),
		).resolves.toBeUndefined();
	});

	it("cancelling an invitation needs REMOVE_MEMBER, not INVITE_MEMBER", async () => {
		await expect(
			check(CANCEL, { invitationId: "inv-1" }, "manager-1"),
		).rejects.toMatchObject({ statusCode: 403 });
		await expect(
			check(CANCEL, { invitationId: "inv-1" }, "admin-1"),
		).resolves.toBeUndefined();
		await expect(
			check(CANCEL, { invitationId: "unknown" }, "manager-1"),
		).resolves.toBeUndefined();
	});
});
