import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	consumeCreditsTx,
	ensurePlanRecurringCreditsTx,
	grantRecurringCreditsTx,
	PLAN_GRANT_REASON,
	revokeRecurringBalancesTx,
} from "../../prisma/queries/credit-balance";

const DAY = 24 * 60 * 60 * 1000;
const FREE = 10_000;

// Regression for "free-plan credits are never granted": the lazy plan
// grant behind ensurePlanCredits, the period check in consume and the
// unlimited consume path — against a migrated database (the partial unique
// indexes are part of the concurrency guarantee).
// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"plan credit grant (integration)",
	() => {
		const runId = randomUUID();
		const meterKey = `it_plan_${runId}`;
		let userId: string;
		let organizationId: string;

		beforeEach(async () => {
			const user = await db.user.create({
				data: {
					id: `it_user_${runId}_${randomUUID()}`,
					name: "Integration Test User",
					email: `it-${randomUUID()}@example.com`,
				},
			});
			userId = user.id;
			const org = await db.organization.create({
				data: {
					id: `it_org_${runId}_${randomUUID()}`,
					name: "Integration Test Org",
					slug: `it-${randomUUID()}`,
					createdAt: new Date(),
				},
			});
			organizationId = org.id;
		});

		afterEach(async () => {
			await db.creditEvent.deleteMany({ where: { meterKey } });
			await db.user.deleteMany({ where: { id: userId } });
			await db.organization.deleteMany({ where: { id: organizationId } });
		});

		const ensureFor = (
			owner: { userId: string } | { organizationId: string },
			now = new Date(),
		) =>
			ensurePlanRecurringCreditsTx({
				...owner,
				meterKey,
				amount: FREE,
				periodEnd: new Date(now.getTime() + 30 * DAY),
				now,
			});

		const grantEvents = (
			owner: { userId: string } | { organizationId: string },
		) =>
			db.creditEvent.count({
				where: { ...owner, meterKey, reason: PLAN_GRANT_REASON },
			});

		const consume = (
			owner: { userId: string } | { organizationId: string },
			amount: number,
		) =>
			consumeCreditsTx({
				...owner,
				meterKey,
				amount,
				reason: "it_ai",
				allowOverage: false,
			});

		it("a free user's first consume succeeds on the granted credits", async () => {
			const before = await consume({ userId }, 100);
			expect(before.ok).toBe(false);

			expect(await ensureFor({ userId })).toBe(true);
			const result = await consume({ userId }, 100);
			expect(result).toMatchObject({ ok: true, source: "recurring" });

			const balance = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(balance.recurringGranted).toBe(FREE);
			expect(balance.recurringConsumed).toBe(100);
			expect(balance.recurringPeriodEnd.getTime()).toBeGreaterThan(
				Date.now() + 29 * DAY,
			);
		});

		it("a free organization's first consume succeeds on the organization's credits", async () => {
			expect(await ensureFor({ organizationId })).toBe(true);
			const result = await consume({ organizationId }, 2_500);
			expect(result.ok).toBe(true);
			expect(result.remaining).toBe(FREE - 2_500);
			// Never touches a personal balance.
			expect(
				await db.creditBalance.count({ where: { userId, meterKey } }),
			).toBe(0);
		});

		it("is idempotent within a period", async () => {
			expect(await ensureFor({ userId })).toBe(true);
			await consume({ userId }, 4_000);
			expect(await ensureFor({ userId })).toBe(false);
			expect(await grantEvents({ userId })).toBe(1);
			const balance = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(balance.recurringConsumed).toBe(4_000);
		});

		it("grants once under concurrent first calls", async () => {
			const results = await Promise.all(
				Array.from({ length: 10 }, () => ensureFor({ userId })),
			);
			expect(results.filter(Boolean)).toHaveLength(1);
			expect(await grantEvents({ userId })).toBe(1);
			const balance = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(balance.recurringGranted).toBe(FREE);
		});

		it("regrants once under concurrent calls after the period ended", async () => {
			await ensureFor({ userId });
			await db.creditBalance.updateMany({
				where: { userId, meterKey },
				data: { recurringPeriodEnd: new Date(Date.now() - DAY) },
			});
			const results = await Promise.all(
				Array.from({ length: 10 }, () => ensureFor({ userId })),
			);
			expect(results.filter(Boolean)).toHaveLength(1);
			expect(await grantEvents({ userId })).toBe(2);
		});

		it("rolls over: an ended period's rest is not spendable, the next period starts fresh", async () => {
			await ensureFor({ userId });
			await consume({ userId }, 9_000);
			await db.creditBalance.updateMany({
				where: { userId, meterKey },
				data: { recurringPeriodEnd: new Date(Date.now() - 1000) },
			});

			// 1,000 left from the ended period — not spendable.
			const stale = await consume({ userId }, 500);
			expect(stale).toMatchObject({ ok: false, remaining: 0 });

			expect(await ensureFor({ userId })).toBe(true);
			const balance = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(balance.recurringGranted).toBe(FREE);
			expect(balance.recurringConsumed).toBe(0);
			expect(balance.recurringPeriodEnd.getTime()).toBeGreaterThan(Date.now());
			expect((await consume({ userId }, 500)).ok).toBe(true);
		});

		it("replaces the empty balance an earlier consume created", async () => {
			// Pre-fix data: the first-touch consume created a zero row with a
			// future period end.
			await consume({ userId }, 10);
			const zero = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(zero.recurringGranted).toBe(0);

			expect(await ensureFor({ userId })).toBe(true);
			expect((await consume({ userId }, 10)).ok).toBe(true);
		});

		it("an owner whose paid plan ended gets the free credits", async () => {
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 500_000,
				periodEnd: new Date(Date.now() + 20 * DAY),
			});
			await consume({ userId }, 600_000 - 100_001);
			await revokeRecurringBalancesTx({ userId, reason: "it_ended" });
			expect((await consume({ userId }, 1)).ok).toBe(false);

			expect(await ensureFor({ userId })).toBe(true);
			const balance = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(balance.recurringGranted).toBe(FREE);
			expect(balance.recurringConsumed).toBe(0);
			expect((await consume({ userId }, 1)).ok).toBe(true);
		});

		it("does not overwrite an active subscription grant of the same amount mid-period", async () => {
			await ensureFor({ userId });
			await consume({ userId }, 3_000);
			// Unchanged plan grant, top-up purchase in between: still no regrant.
			await db.creditEvent.create({
				data: {
					userId,
					meterKey,
					amount: 1,
					source: "admin_grant",
					reason: "topup_purchase",
				},
			});
			expect(await ensureFor({ userId })).toBe(false);
		});

		it("records unlimited usage without a balance and never blocks", async () => {
			const result = await consumeCreditsTx({
				userId,
				meterKey,
				amount: 1_000_000,
				reason: "it_unlimited",
				allowOverage: false,
				unlimited: true,
				idempotencyKey: "it-unlimited-1",
			});
			expect(result).toMatchObject({
				ok: true,
				consumed: 1_000_000,
				source: "unlimited",
			});
			expect(
				await db.creditBalance.count({ where: { userId, meterKey } }),
			).toBe(0);

			const replay = await consumeCreditsTx({
				userId,
				meterKey,
				amount: 1_000_000,
				reason: "it_unlimited",
				allowOverage: false,
				unlimited: true,
				idempotencyKey: "it-unlimited-1",
			});
			expect(replay).toMatchObject({ ok: true, deduplicated: true });
			expect(
				await db.creditEvent.count({
					where: { userId, meterKey, source: "unlimited" },
				}),
			).toBe(1);
		});
	},
);
