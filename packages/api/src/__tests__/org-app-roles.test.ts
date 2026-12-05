import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";
import { organizationsRouter } from "../modules/organizations/router";

/**
 * App org roles (`app-org-roles.ts`) through the invite and role-change
 * API: accepted by name, ranked by their base, and never a way for an
 * admin to hand out a permission it does not hold itself.
 */

// Literal permission strings: importing rbac inside this factory would
// load the module being mocked.
vi.mock("../../../rbac/src/app-org-roles", () => ({
	appOrgRoles: {
		billing: {
			base: "member",
			grants: ["view:org-settings-billing", "view:payment"],
		},
		closer: { base: "member", grants: ["delete:organization"] },
	},
}));

vi.mock("@fuutu/auth", () => ({
	auth: {
		api: {
			getFullOrganization: vi.fn(),
			createInvitation: vi.fn(),
			updateMemberRole: vi.fn(),
			removeMember: vi.fn(),
		},
	},
}));

vi.mock("@fuutu/db", () => ({
	getOrganizationBySlug: vi.fn(),
	getInvitationOrganizationId: vi.fn(),
	countOrganizationsForUser: vi.fn().mockResolvedValue(0),
	countOwnedOrganizationsForUser: vi.fn().mockResolvedValue(0),
	countOrganizationMembers: vi.fn().mockResolvedValue(0),
	getActiveSubscriptionForUser: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionForOrganization: vi.fn().mockResolvedValue(null),
	getOrganizationWithMembers: vi.fn().mockResolvedValue(null),
	findOrganizationMember: vi.fn().mockResolvedValue(null),
}));

vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));

const { auth } = await import("@fuutu/auth");

// The session user is user-1.
const ctx = makeSession<Context>(makeUser());

function orgWith(actorRole: string, others: { role: string }[] = []) {
	return {
		id: "org-1",
		name: "Acme",
		slug: "acme",
		createdAt: new Date("2024-01-01"),
		members: [
			{ userId: "user-1", role: actorRole, id: "member-1" },
			...others.map((o, i) => ({
				userId: `user-${i + 2}`,
				role: o.role,
				id: `member-${i + 2}`,
			})),
		],
		invitations: [],
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(auth.api.createInvitation).mockResolvedValue({
		id: "inv-1",
	} as never);
	vi.mocked(auth.api.updateMemberRole).mockResolvedValue({} as never);
});

const invite = (role: string) =>
	call(
		organizationsRouter.members.invite,
		{ organizationId: "org-1", email: "new@fuutu.local", role },
		{ context: ctx },
	);

const changeRole = (role: string) =>
	call(
		organizationsRouter.members.updateRole,
		{ organizationId: "org-1", memberId: "member-2", role },
		{ context: ctx },
	);

describe("invite with app roles", () => {
	it("an admin invites with an app role it covers", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin") as never,
		);
		await invite("billing");
		expect(auth.api.createInvitation).toHaveBeenCalledWith(
			expect.objectContaining({
				body: expect.objectContaining({ role: "billing" }),
			}),
		);
	});

	it("an admin may not invite with a role granting what it lacks", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin") as never,
		);
		await expect(invite("closer")).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		expect(auth.api.createInvitation).not.toHaveBeenCalled();
	});

	it("rejects an unknown or comma-joined role", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("owner") as never,
		);
		await expect(invite("root")).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		await expect(invite("admin,owner")).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		expect(auth.api.createInvitation).not.toHaveBeenCalled();
	});
});

describe("role change with app roles", () => {
	it("an admin moves a member to an app role it covers", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin", [{ role: "member" }]) as never,
		);
		await changeRole("billing");
		expect(auth.api.updateMemberRole).toHaveBeenCalledWith(
			expect.objectContaining({
				body: expect.objectContaining({
					role: "billing",
					memberId: "member-2",
				}),
			}),
		);
	});

	it("an admin may not assign a role granting what it lacks", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin", [{ role: "member" }]) as never,
		);
		await expect(changeRole("closer")).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		expect(auth.api.updateMemberRole).not.toHaveBeenCalled();
	});

	it("an admin may not change a member whose role grants more than it holds", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin", [{ role: "closer" }]) as never,
		);
		await expect(changeRole("member")).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
	});

	it("an owner may assign any app role", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("owner", [{ role: "member" }]) as never,
		);
		await changeRole("closer");
		expect(auth.api.updateMemberRole).toHaveBeenCalled();
	});

	it("rejects an unknown role", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("owner", [{ role: "member" }]) as never,
		);
		await expect(changeRole("root")).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
	});
});

describe("removing members with app roles", () => {
	const remove = () =>
		call(
			organizationsRouter.members.remove,
			{ organizationId: "org-1", memberIdOrEmail: "member-2" },
			{ context: ctx },
		);

	it("an admin removes a member with an app role it covers", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin", [{ role: "billing" }]) as never,
		);
		vi.mocked(auth.api.removeMember).mockResolvedValue({} as never);
		await remove();
		expect(auth.api.removeMember).toHaveBeenCalled();
	});

	it("an admin may not remove a member whose role grants more than it holds", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin", [{ role: "closer" }]) as never,
		);
		await expect(remove()).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(auth.api.removeMember).not.toHaveBeenCalled();
	});
});
