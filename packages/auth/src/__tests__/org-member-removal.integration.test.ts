// With `exposeAuthEndpoints` on, Better Auth's own member removal, invitation cancel and listing keep the kit's rules.
import { randomUUID } from "node:crypto";
import { db } from "@fuutu/db/internal/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDeletionFixtures, type FixtureUser } from "./deletion-fixtures";

vi.mock("../config", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../config")>();
	return {
		...actual,
		authConfig: {
			...actual.authConfig,
			organizations: {
				...actual.authConfig.organizations,
				exposeAuthEndpoints: true,
			},
		},
	};
});

// Literal permission strings: importing rbac in this factory would load the mocked module.
vi.mock("../../../rbac/src/app-org-roles", () => ({
	appOrgRoles: {
		remover: { base: "member", grants: ["remove:member"] },
		inviter: { base: "member", grants: ["invite:member"] },
	},
}));

// RUN_DB_TESTS is a test-flag exception to the no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"organization member removal and invitations over Better Auth (integration)",
	() => {
		type Auth = typeof import("../index")["auth"];
		let auth: Auth;
		const prefix = `it_rm_${randomUUID().slice(0, 8)}`;
		const { cleanup, createUser } = createDeletionFixtures(() => auth, prefix);
		const organizationId = `${prefix}_org`;
		const invitationId = `${prefix}_inv`;
		const inviteeEmail = `${prefix}_invitee@example.com`;
		const users = {} as Record<
			| "owner"
			| "coOwner"
			| "admin"
			| "admin2"
			| "admin3"
			| "admin4"
			| "remover"
			| "inviter"
			| "member"
			| "member2"
			| "leaver",
			FixtureUser
		>;

		async function request(
			user: FixtureUser,
			path: string,
			body?: unknown,
		): Promise<Response> {
			const { baseURL } = await auth.$context;
			const headers = new Headers(user.headers);
			headers.set("origin", new URL(baseURL).origin);
			if (body !== undefined) headers.set("content-type", "application/json");
			return auth.handler(
				new Request(`${baseURL}${path}`, {
					method: body === undefined ? "GET" : "POST",
					headers,
					body: body === undefined ? undefined : JSON.stringify(body),
				}),
			);
		}

		const remove = (actor: FixtureUser, memberIdOrEmail: string) =>
			request(actor, "/organization/remove-member", {
				memberIdOrEmail,
				organizationId,
			});

		const isMember = async (user: FixtureUser) =>
			(await db.member.count({
				where: { organizationId, userId: user.id },
			})) === 1;

		const invitationStatus = async () =>
			(
				await db.invitation.findUnique({
					where: { id: invitationId },
					select: { status: true },
				})
			)?.status;

		beforeAll(async () => {
			({ auth } = await import("../index"));
			await db.organization.create({
				data: {
					id: organizationId,
					name: "Member Removal",
					slug: organizationId.replaceAll("_", "-"),
					createdAt: new Date(),
				},
			});
			const roles = {
				owner: "owner",
				coOwner: "owner",
				admin: "admin",
				admin2: "admin",
				admin3: "admin",
				admin4: "admin",
				remover: "remover",
				inviter: "inviter",
				member: "member",
				member2: "member",
				leaver: "member",
			} as const;
			for (const [key, role] of Object.entries(roles)) {
				const user = await createUser();
				users[key as keyof typeof roles] = user;
				await db.member.create({
					data: {
						id: `${user.id}_m`,
						organizationId,
						userId: user.id,
						role,
						createdAt: new Date(),
					},
				});
			}
			await db.invitation.create({
				data: {
					id: invitationId,
					organizationId,
					email: inviteeEmail,
					role: "member",
					status: "pending",
					expiresAt: new Date(Date.now() + 86_400_000),
					inviterId: users.owner.id,
				},
			});
		});

		afterAll(cleanup);

		it("refuses an admin removing another admin", async () => {
			const res = await remove(users.admin, `${users.admin2.id}_m`);
			expect(res.status).toBe(403);
			expect(await isMember(users.admin2)).toBe(true);
		});

		it("refuses an admin removing an owner", async () => {
			const res = await remove(users.admin, `${users.owner.id}_m`);
			expect(res.status).toBe(403);
			expect(await isMember(users.owner)).toBe(true);
		});

		it("refuses an owner removing another owner", async () => {
			const res = await remove(users.owner, `${users.coOwner.id}_m`);
			expect(res.status).toBe(403);
			expect(await isMember(users.coOwner)).toBe(true);
		});

		it("refuses a member-ranked role with remove-member removing an admin, by id or email", async () => {
			const byId = await remove(users.remover, `${users.admin4.id}_m`);
			expect(byId.status).toBe(403);
			const byEmail = await remove(users.remover, users.admin4.email);
			expect(byEmail.status).toBe(403);
			expect(await isMember(users.admin4)).toBe(true);
		});

		it("refuses a role with invite-member only cancelling an invitation", async () => {
			const res = await request(
				users.inviter,
				"/organization/cancel-invitation",
				{
					invitationId,
				},
			);
			expect(res.status).toBe(403);
			expect(await invitationStatus()).toBe("pending");
		});

		it("refuses the invitation list to a plain member", async () => {
			const explicit = await request(
				users.member,
				`/organization/list-invitations?organizationId=${organizationId}`,
			);
			expect(explicit.status).toBe(403);
			expect(await explicit.text()).not.toContain(inviteeEmail);
		});

		it("lists the invitations for an admin", async () => {
			const res = await request(
				users.admin,
				`/organization/list-invitations?organizationId=${organizationId}`,
			);
			expect(res.status).toBe(200);
			expect(await res.text()).toContain(inviteeEmail);
		});

		it("lets an admin remove a member and the owner remove an admin", async () => {
			const byAdmin = await remove(users.admin, `${users.member2.id}_m`);
			expect(byAdmin.status).toBe(200);
			expect(await isMember(users.member2)).toBe(false);
			const byOwner = await remove(users.owner, users.admin3.email);
			expect(byOwner.status).toBe(200);
			expect(await isMember(users.admin3)).toBe(false);
		});

		it("lets a member leave on their own", async () => {
			const res = await request(users.leaver, "/organization/leave", {
				organizationId,
			});
			expect(res.status).toBe(200);
			expect(await isMember(users.leaver)).toBe(false);
		});

		it("lets an admin cancel an invitation", async () => {
			const res = await request(
				users.admin,
				"/organization/cancel-invitation",
				{
					invitationId,
				},
			);
			expect(res.status).toBe(200);
			expect(await invitationStatus()).toBe("canceled");
		});
	},
);
