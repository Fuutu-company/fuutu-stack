import { describe, expect, it, vi } from "vitest";
import { assertRoleAssignmentAllowed } from "../hooks/org-role-assignment";

// Literal permission strings: importing rbac in this factory would load the mocked module.
vi.mock("../../../rbac/src/app-org-roles", () => ({
	appOrgRoles: {
		manager: {
			base: "member",
			grants: ["update:organization", "invite:member"],
		},
	},
}));

const MEMBERS: Record<string, { userId: string; role: string }> = {
	"m-owner": { userId: "owner-1", role: "owner" },
	"m-admin": { userId: "admin-1", role: "admin" },
	"m-manager": { userId: "manager-1", role: "manager" },
	"m-member": { userId: "member-1", role: "member" },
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
	});
}

const UPDATE = "/organization/update-member-role";
const INVITE = "/organization/invite-member";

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
});
