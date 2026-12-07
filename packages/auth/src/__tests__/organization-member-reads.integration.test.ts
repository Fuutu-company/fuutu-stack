// Better Auth's own member reads over HTTP: a plain member must not get the member list or others' roles.
import { randomUUID } from "node:crypto";
import { db } from "@fuutu/db/internal/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDeletionFixtures, type FixtureUser } from "./deletion-fixtures";

// RUN_DB_TESTS is a test-flag exception to the no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"organization member reads (integration)",
	() => {
		type Auth = typeof import("../index")["auth"];
		let auth: Auth;
		const prefix = `it_mr_${randomUUID().slice(0, 8)}`;
		const { cleanup, createUser } = createDeletionFixtures(() => auth, prefix);
		const organizationId = `${prefix}_org`;
		let owner: FixtureUser;
		let admin: FixtureUser;
		let member: FixtureUser;

		async function get(user: FixtureUser, path: string) {
			const { baseURL } = await auth.$context;
			return auth.handler(
				new Request(`${baseURL}${path}`, { headers: user.headers }),
			);
		}

		beforeAll(async () => {
			({ auth } = await import("../index"));
			owner = await createUser();
			admin = await createUser();
			member = await createUser();
			await db.organization.create({
				data: {
					id: organizationId,
					name: "Member Reads",
					slug: organizationId.replaceAll("_", "-"),
					createdAt: new Date(),
				},
			});
			for (const [user, role] of [
				[owner, "owner"],
				[admin, "admin"],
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

		it("refuses the member list to a plain member", async () => {
			const res = await get(
				member,
				`/organization/list-members?organizationId=${organizationId}`,
			);
			expect(res.status).toBe(403);
			expect(await res.text()).not.toContain(owner.email);
		});

		it("lists the members for an admin", async () => {
			const res = await get(
				admin,
				`/organization/list-members?organizationId=${organizationId}`,
			);
			expect(res.status).toBe(200);
			const body = (await res.json()) as { total: number };
			expect(body.total).toBe(3);
		});

		it("refuses a plain member another member's role, keeps their own", async () => {
			const other = await get(
				member,
				`/organization/get-active-member-role?organizationId=${organizationId}&userId=${owner.id}`,
			);
			expect(other.status).toBe(403);

			const own = await get(
				member,
				`/organization/get-active-member-role?organizationId=${organizationId}`,
			);
			expect(own.status).toBe(200);
			expect(await own.json()).toEqual({ role: "member" });
		});
	},
);
