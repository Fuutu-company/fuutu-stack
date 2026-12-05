import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	consumeCreditsTx,
	grantTopUpCreditsTx,
} from "../../prisma/queries/credit-balance";
import { getActiveCreditPackages } from "../../prisma/queries/credit-package";

const DAY_MS = 24 * 60 * 60 * 1000;

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"credit package spend order + actor attribution (integration)",
	() => {
		const runId = randomUUID();
		const meterKey = `it_order_${runId}`;
		let organizationId: string;
		let memberId: string;

		beforeEach(async () => {
			const user = await db.user.create({
				data: {
					id: `it_user_${runId}_${randomUUID()}`,
					name: "Order Test Member",
					email: `it-${randomUUID()}@example.com`,
				},
			});
			memberId = user.id;
			const org = await db.organization.create({
				data: {
					id: `it_org_${runId}_${randomUUID()}`,
					name: "Order Test Org",
					slug: `it-${randomUUID()}`,
					createdAt: new Date(),
				},
			});
			organizationId = org.id;
		});

		afterEach(async () => {
			await db.creditEvent.deleteMany({ where: { meterKey } });
			await db.creditPackage.deleteMany({ where: { meterKey } });
			await db.creditBalance.deleteMany({ where: { meterKey } });
			await db.organization.deleteMany({ where: { id: organizationId } });
			await db.user.deleteMany({ where: { id: memberId } });
		});

		const pkg = (amount: number, expiresInDays: number | null) =>
			grantTopUpCreditsTx({
				organizationId,
				meterKey,
				amount,
				expiresAt:
					expiresInDays === null
						? null
						: new Date(Date.now() + expiresInDays * DAY_MS),
			});

		it("spends the package expiring soonest first and a never-expiring one last", async () => {
			// Created oldest → newest: never-expiring, 10 days, 2 days.
			await pkg(100, null);
			await pkg(100, 10);
			await pkg(100, 2);

			const ordered = await getActiveCreditPackages({
				organizationId,
				meterKey,
			});
			expect(ordered.map((p) => p.expiresAt === null)).toEqual([
				false,
				false,
				true,
			]);
			expect(ordered[0]?.expiresAt?.getTime()).toBeLessThan(
				ordered[1]?.expiresAt?.getTime() ?? 0,
			);

			const result = await consumeCreditsTx({
				organizationId,
				meterKey,
				amount: 150,
				reason: "it_order",
				allowOverage: false,
			});
			expect(result.ok).toBe(true);

			const after = await db.creditPackage.findMany({
				where: { organizationId, meterKey },
			});
			const consumedBy = (days: number | null) =>
				after.find((p) =>
					days === null
						? p.expiresAt === null
						: p.expiresAt !== null &&
							Math.abs(p.expiresAt.getTime() - Date.now() - days * DAY_MS) <
								DAY_MS / 2,
				)?.consumed;
			expect(consumedBy(2)).toBe(100);
			expect(consumedBy(10)).toBe(50);
			expect(consumedBy(null)).toBe(0);
		});

		it("an explicit lower priority still goes first", async () => {
			await pkg(100, 2);
			await grantTopUpCreditsTx({
				organizationId,
				meterKey,
				amount: 100,
				expiresAt: null,
				priority: 1,
			});

			await consumeCreditsTx({
				organizationId,
				meterKey,
				amount: 50,
				reason: "it_priority",
				allowOverage: false,
			});

			const prioritized = await db.creditPackage.findFirst({
				where: { organizationId, meterKey, priority: 1 },
			});
			expect(prioritized?.consumed).toBe(50);
		});

		it("records the acting member on every event of an org consume", async () => {
			await pkg(30, 5);
			await pkg(30, null);

			await consumeCreditsTx({
				organizationId,
				meterKey,
				amount: 50,
				reason: "it_actor",
				allowOverage: false,
				actorUserId: memberId,
			});

			const events = await db.creditEvent.findMany({
				where: { organizationId, meterKey, reason: "it_actor" },
			});
			expect(events.length).toBe(2);
			expect(events.every((e) => e.actorUserId === memberId)).toBe(true);
			expect(events.every((e) => e.userId === null)).toBe(true);
		});

		it("keeps the event when the acting user is deleted (actor set to null)", async () => {
			await pkg(30, null);
			await consumeCreditsTx({
				organizationId,
				meterKey,
				amount: 10,
				reason: "it_actor_deleted",
				allowOverage: false,
				actorUserId: memberId,
			});
			await db.user.delete({ where: { id: memberId } });

			const event = await db.creditEvent.findFirst({
				where: { organizationId, meterKey, reason: "it_actor_deleted" },
			});
			expect(event).not.toBeNull();
			expect(event?.actorUserId).toBeNull();
		});
	},
);
