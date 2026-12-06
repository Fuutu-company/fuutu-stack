import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	createExclusiveSubscriptionPurchase,
	createPurchase,
	getActiveSubscriptionForOrganization,
	getBillingNoticeRecipients,
	getPurchasesForOwnerByProvider,
	getSubscriptionsEndingBetween,
} from "../../prisma/queries/purchase";

const DAY_MS = 24 * 60 * 60 * 1000;

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"manual purchases (integration)",
	() => {
		const runId = randomUUID();
		let organizationId: string;
		const userIds: string[] = [];

		beforeEach(async () => {
			organizationId = (
				await db.organization.create({
					data: {
						id: `it_org_${runId}_${randomUUID()}`,
						name: "Manual Org",
						slug: `it-${randomUUID()}`,
						createdAt: new Date(),
					},
				})
			).id;
			for (const role of ["owner", "admin,member", "member"]) {
				const user = await db.user.create({
					data: {
						id: `it_user_${runId}_${randomUUID()}`,
						name: role,
						email: `it-${randomUUID()}@example.com`,
						locale: "de",
					},
				});
				userIds.push(user.id);
				await db.member.create({
					data: {
						id: randomUUID(),
						organizationId,
						userId: user.id,
						role,
						createdAt: new Date(),
					},
				});
			}
		});

		afterEach(async () => {
			await db.purchase.deleteMany({ where: { organizationId } });
			await db.organization.deleteMany({ where: { id: organizationId } });
			await db.user.deleteMany({ where: { id: { in: userIds } } });
			userIds.length = 0;
		});

		const manual = (status: "ACTIVE" | "SCHEDULED_CANCEL", end: Date | null) =>
			createPurchase({
				type: "SUBSCRIPTION",
				status,
				provider: "manual",
				priceId: "manual:pro",
				productId: null,
				subscriptionId: `manual_${randomUUID()}`,
				currentPeriodEnd: end,
				organizationId,
				metadata: { manual: { reason: "it" } },
			});

		it("a timed manual plan grants access until its end — no cron needed", async () => {
			const row = await manual(
				"SCHEDULED_CANCEL",
				new Date(Date.now() + 2 * DAY_MS),
			);
			expect(
				(await getActiveSubscriptionForOrganization(organizationId))?.id,
			).toBe(row.id);
			await db.purchase.update({
				where: { id: row.id },
				data: { currentPeriodEnd: new Date(Date.now() - 1_000) },
			});
			expect(
				await getActiveSubscriptionForOrganization(organizationId),
			).toBeNull();
		});

		it("an unlimited manual plan (ACTIVE, no end) grants access", async () => {
			const row = await manual("ACTIVE", null);
			expect(
				(await getActiveSubscriptionForOrganization(organizationId))?.id,
			).toBe(row.id);
		});

		it("finds manual plans by provider and those ending inside a window", async () => {
			const soon = await manual(
				"SCHEDULED_CANCEL",
				new Date(Date.now() + 3 * DAY_MS),
			);
			await manual("ACTIVE", null);
			expect(
				await getPurchasesForOwnerByProvider({ organizationId }, "manual"),
			).toHaveLength(2);
			const ending = await getSubscriptionsEndingBetween({
				provider: "manual",
				from: new Date(),
				until: new Date(Date.now() + 7 * DAY_MS),
			});
			expect(ending.map((p) => p.id)).toContain(soon.id);
			expect(ending.every((p) => p.provider === "manual")).toBe(true);
		});

		it("billing notices go to the org's owners and admins (exact role match)", async () => {
			const recipients = await getBillingNoticeRecipients({ organizationId });
			expect(recipients.map((r) => r.userId).sort()).toEqual(
				[userIds[0], userIds[1]].sort(),
			);
			expect(recipients[0]?.locale).toBe("de");
		});

		// Regression (security): two parallel assigns could both pass the
		// "no active manual plan" check and create two manual plans.
		it("parallel exclusive creates make exactly one live manual plan", async () => {
			const results = await Promise.all(
				Array.from({ length: 6 }, () =>
					createExclusiveSubscriptionPurchase({
						type: "SUBSCRIPTION",
						status: "ACTIVE",
						provider: "manual",
						priceId: "manual:pro",
						productId: null,
						subscriptionId: `manual_${randomUUID()}`,
						currentPeriodEnd: null,
						organizationId,
					}),
				),
			);
			expect(results.filter(Boolean)).toHaveLength(1);
			expect(
				await getPurchasesForOwnerByProvider({ organizationId }, "manual"),
			).toHaveLength(1);
		});

		it("an ended timed manual plan does not block a new one", async () => {
			await manual("SCHEDULED_CANCEL", new Date(Date.now() - DAY_MS));
			const created = await createExclusiveSubscriptionPurchase({
				type: "SUBSCRIPTION",
				status: "ACTIVE",
				provider: "manual",
				priceId: "manual:pro",
				productId: null,
				subscriptionId: `manual_${randomUUID()}`,
				currentPeriodEnd: null,
				organizationId,
			});
			expect(created).not.toBeNull();
		});
	},
);
