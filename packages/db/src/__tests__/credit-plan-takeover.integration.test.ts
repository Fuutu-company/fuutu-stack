import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	consumeCreditsTx,
	ensurePlanRecurringCreditsTx,
	getCreditBalance,
	grantRecurringCreditsTx,
	takeOverPlanGrantTx,
} from "../../prisma/queries/credit-balance";

const DAY = 24 * 60 * 60 * 1000;

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"subscription takes over a running plan grant (integration)",
	() => {
		const runId = randomUUID();
		const meterKey = `it_takeover_${runId}`;
		let userId: string;

		beforeEach(async () => {
			userId = (
				await db.user.create({
					data: {
						id: `it_user_${runId}_${randomUUID()}`,
						name: "Takeover",
						email: `it-${randomUUID()}@example.com`,
					},
				})
			).id;
		});

		afterEach(async () => {
			await db.creditEvent.deleteMany({ where: { meterKey } });
			await db.creditBalance.deleteMany({ where: { meterKey } });
			await db.user.deleteMany({ where: { id: userId } });
		});

		const lazyGrant = (amount: number) =>
			ensurePlanRecurringCreditsTx({
				userId,
				meterKey,
				amount,
				periodEnd: new Date(Date.now() + 300 * DAY),
				metadata: { planId: "lifetime" },
			});
		const spend = (amount: number) =>
			consumeCreditsTx({
				userId,
				meterKey,
				amount,
				reason: "it",
				allowOverage: false,
			});

		// Regression: a year-long lazy grant (e.g. an ended bigger plan's
		// successor) kept the balance until its own period ended.
		it("replaces a running plan grant now, keeping what was spent", async () => {
			expect(await lazyGrant(1_000)).toBe("granted");
			expect((await spend(100)).ok).toBe(true);
			const periodEnd = new Date(Date.now() + 20 * DAY);

			expect(
				await takeOverPlanGrantTx({
					userId,
					meterKey,
					amount: 5_000,
					periodEnd,
				}),
			).toBe(true);
			expect(await getCreditBalance({ userId, meterKey })).toMatchObject({
				recurringGranted: 5_000,
				recurringConsumed: 100,
				recurringPeriodEnd: periodEnd,
			});
			// The subscription owns it now: a second call changes nothing.
			expect(
				await takeOverPlanGrantTx({
					userId,
					meterKey,
					amount: 5_000,
					periodEnd,
				}),
			).toBe(false);
			expect(
				(await getCreditBalance({ userId, meterKey }))?.recurringConsumed,
			).toBe(100);
		});

		it("never takes over a subscription or manual grant", async () => {
			const periodEnd = new Date(Date.now() + 20 * DAY);
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 2_000,
				periodEnd,
			});
			expect(
				await takeOverPlanGrantTx({
					userId,
					meterKey,
					amount: 5_000,
					periodEnd,
				}),
			).toBe(false);
			await db.creditEvent.deleteMany({ where: { meterKey } });
			await db.creditBalance.deleteMany({ where: { meterKey } });

			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 2_000,
				periodEnd,
				reason: "manual_grant",
			});
			expect(
				await takeOverPlanGrantTx({
					userId,
					meterKey,
					amount: 5_000,
					periodEnd,
				}),
			).toBe(false);
			expect(
				(await getCreditBalance({ userId, meterKey }))?.recurringGranted,
			).toBe(2_000);
		});
	},
);
