// With `exposeAuthEndpoints` on, Better Auth's own role-change and invite endpoints keep the rank rule.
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
		manager: {
			base: "member",
			grants: ["update:organization", "invite:member"],
		},
	},
}));

// RUN_DB_TESTS is a test-flag exception to the no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"organization role assignment over Better Auth (integration)",
	() => {
		type Auth = typeof import("../index")["auth"];
		let auth: Auth;
		const prefix = `it_ra_${randomUUID().slice(0, 8)}`;
		const { cleanup, createUser } = createDeletionFixtures(() => auth, prefix);
		const organizationId = `${prefix}_org`;
		let owner: FixtureUser;
		let manager: FixtureUser;
		let member: FixtureUser;

		async function post(user: FixtureUser, path: string, body: unknown) {
			const { baseURL } = await auth.$context;
			const headers = new Headers(user.headers);
			headers.set("content-type", "application/json");
			headers.set("origin", new URL(baseURL).origin);
			return auth.handler(
				new Request(`${baseURL}${path}`, {
					method: "POST",
					headers,
					body: JSON.stringify(body),
				}),
			);
		}

		const roleOf = async (user: FixtureUser) =>
			(
				await db.member.findFirst({
					where: { organizationId, userId: user.id },
					select: { role: true },
				})
			)?.role;

		beforeAll(async () => {
			({ auth } = await import("../index"));
			owner = await createUser();
			manager = await createUser();
			member = await createUser();
			await db.organization.create({
				data: {
					id: organizationId,
					name: "Role Assignment",
					slug: organizationId.replaceAll("_", "-"),
					createdAt: new Date(),
				},
			});
			for (const [user, role] of [
				[owner, "owner"],
				[manager, "manager"],
				[member, "member"],
			] as const) {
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
		});

		afterAll(cleanup);

		it("refuses a member-ranked custom role that makes itself admin", async () => {
			const res = await post(manager, "/organization/update-member-role", {
				memberId: `${manager.id}_m`,
				role: "admin",
				organizationId,
			});
			expect(res.status).toBe(403);
			expect(await roleOf(manager)).toBe("manager");
		});

		it("refuses a member-ranked custom role that promotes a member to admin", async () => {
			const res = await post(manager, "/organization/update-member-role", {
				memberId: `${member.id}_m`,
				role: "admin",
				organizationId,
			});
			expect(res.status).toBe(403);
			expect(await roleOf(member)).toBe("member");
		});

		it("refuses a member-ranked custom role inviting an admin", async () => {
			const res = await post(manager, "/organization/invite-member", {
				email: `${prefix}_invitee@example.com`,
				role: "admin",
				organizationId,
			});
			expect(res.status).toBe(403);
			expect(await db.invitation.count({ where: { organizationId } })).toBe(0);
		});

		it("still lets the owner change a member's role", async () => {
			const res = await post(owner, "/organization/update-member-role", {
				memberId: `${member.id}_m`,
				role: "admin",
				organizationId,
			});
			expect(res.status).toBe(200);
			expect(await roleOf(member)).toBe("admin");
		});
	},
);
