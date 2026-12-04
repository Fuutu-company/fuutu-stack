import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	countOrganizationsForUser,
	countOwnedOrganizationsForUser,
} from "../../prisma/queries/organization";

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"countOwnedOrganizationsForUser (integration)",
	() => {
		const runId = randomUUID();
		let userId: string;
		let otherId: string;
		const orgIds: string[] = [];

		async function org(roles: { userId: string; role: string }[]) {
			const id = `it_org_${runId}_${randomUUID()}`;
			orgIds.push(id);
			await db.organization.create({
				data: {
					id,
					name: "Integration Org",
					slug: id.toLowerCase(),
					createdAt: new Date(),
					members: {
						create: roles.map((r) => ({
							id: randomUUID(),
							userId: r.userId,
							role: r.role,
							createdAt: new Date(),
						})),
					},
				},
			});
		}

		async function user() {
			const u = await db.user.create({
				data: {
					id: `it_user_${runId}_${randomUUID()}`,
					name: "Integration Test User",
					email: `it-${randomUUID()}@example.com`,
				},
			});
			return u.id;
		}

		beforeEach(async () => {
			userId = await user();
			otherId = await user();
		});

		afterEach(async () => {
			await db.organization.deleteMany({ where: { id: { in: orgIds } } });
			await db.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
			orgIds.length = 0;
		});

		// The owner's case: member of someone else's (Pro) org, owner of one.
		it("counts owned orgs only — joined orgs never count", async () => {
			await org([
				{ userId: otherId, role: "owner" },
				{ userId, role: "member" },
			]);
			await org([
				{ userId: otherId, role: "owner" },
				{ userId, role: "admin" },
			]);
			await org([{ userId, role: "owner" }]);

			expect(await countOrganizationsForUser(userId)).toBe(3);
			expect(await countOwnedOrganizationsForUser(userId)).toBe(1);
		});

		it("matches owner inside a Better Auth role list", async () => {
			await org([{ userId, role: "admin,owner" }]);
			await org([
				{ userId, role: "owner" },
				{ userId: otherId, role: "owner" },
			]);
			await org([{ userId, role: "owners" }]);

			expect(await countOwnedOrganizationsForUser(userId)).toBe(2);
		});
	},
);
