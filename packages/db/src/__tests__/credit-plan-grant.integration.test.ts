import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	consumeCreditsTx,
	ensurePlanRecurringCreditsTx,
	grantRecurringCreditsTx,
	grantTopUpCreditsTx,
	PLAN_GRANT_SOURCE,
	resetRecurringBalancesTx,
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
				where: { ...owner, meterKey, source: PLAN_GRANT_SOURCE },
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

			expect(await ensureFor({ userId })).toBe("granted");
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
			expect(await ensureFor({ organizationId })).toBe("granted");
			const result = await consume({ organizationId }, 2_500);
			expect(result.ok).toBe(true);
			expect(result.remaining).toBe(FREE - 2_500);
			// Never touches a personal balance.
			expect(
				await db.creditBalance.count({ where: { userId, meterKey } }),
			).toBe(0);
		});

		it("is idempotent within a period", async () => {
			expect(await ensureFor({ userId })).toBe("granted");
			await consume({ userId }, 4_000);
			expect(await ensureFor({ userId })).toBe("current");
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
			expect(results.filter((r) => r === "granted")).toHaveLength(1);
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
			expect(results.filter((r) => r === "granted")).toHaveLength(1);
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

			expect(await ensureFor({ userId })).toBe("granted");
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

			expect(await ensureFor({ userId })).toBe("granted");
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

			expect(await ensureFor({ userId })).toBe("granted");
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
			expect(await ensureFor({ userId })).toBe("current");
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

		// ─── Review fixes ────────────────────────────────────────────────

		it("records plan grants with their own source, apart from admin grants", async () => {
			await ensureFor({ userId });
			const events = await db.creditEvent.findMany({
				where: { userId, meterKey },
			});
			expect(events).toHaveLength(1);
			expect(events[0]).toMatchObject({
				source: "plan_grant",
				reason: "plan_grant",
				amount: FREE,
			});
		});

		it("dunning recovery: the renewal replaces a free plan grant with a later period end", async () => {
			const jan1 = new Date("2027-01-01T00:00:00Z");
			const jan5 = new Date("2027-01-05T00:00:00Z");
			const feb1 = new Date("2027-02-01T00:00:00Z");
			// Paid period ending Jan 1, then a free plan grant on Jan 5
			// (ending Feb 5) while the subscription was not access-gating.
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 500_000,
				periodEnd: jan1,
			});
			expect(await ensureFor({ userId }, jan5)).toBe("granted");
			const free = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(free.recurringPeriodEnd.getTime()).toBeGreaterThan(feb1.getTime());

			// Jan 6: payment recovered, renewal with period end Feb 1.
			const reset = await resetRecurringBalancesTx({
				userId,
				newPeriodEnd: feb1,
				newGranted: { [meterKey]: 500_000 },
			});
			expect(reset).toHaveLength(1);
			const paid = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(paid).toMatchObject({
				recurringGranted: 500_000,
				recurringConsumed: 0,
				recurringPeriodEnd: feb1,
			});
		});

		it("dunning recovery: an activation grant replaces a free plan grant with a later period end", async () => {
			const jan5 = new Date("2027-01-05T00:00:00Z");
			const feb1 = new Date("2027-02-01T00:00:00Z");
			expect(await ensureFor({ userId }, jan5)).toBe("granted");
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 500_000,
				periodEnd: feb1,
			});
			const paid = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(paid).toMatchObject({
				recurringGranted: 500_000,
				recurringPeriodEnd: feb1,
			});
		});

		it("a subscription balance still never regresses to an older period", async () => {
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 500_000,
				periodEnd: new Date("2027-03-01T00:00:00Z"),
			});
			await resetRecurringBalancesTx({
				userId,
				newPeriodEnd: new Date("2027-02-01T00:00:00Z"),
				newGranted: { [meterKey]: 500_000 },
			});
			const balance = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(balance.recurringPeriodEnd).toEqual(
				new Date("2027-03-01T00:00:00Z"),
			);
		});

		it("no grace: an expired paid balance blocks immediately", async () => {
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 1_000,
				periodEnd: new Date(Date.now() + DAY),
			});
			expect((await consume({ userId }, 100)).ok).toBe(true);
			// The paid period ended a minute ago — nothing left to spend.
			await db.creditBalance.updateMany({
				where: { userId, meterKey },
				data: { recurringPeriodEnd: new Date(Date.now() - 60_000) },
			});
			expect(await consume({ userId }, 1)).toMatchObject({
				ok: false,
				remaining: 0,
			});
		});

		it("self-heal: a subscription grant for the provider's current period reopens an ended balance once", async () => {
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 1_000,
				periodEnd: new Date(Date.now() + DAY),
			});
			await consume({ userId }, 900);
			await db.creditBalance.updateMany({
				where: { userId, meterKey },
				data: { recurringPeriodEnd: new Date(Date.now() - 60_000) },
			});
			expect((await consume({ userId }, 1)).ok).toBe(false);

			// The provider row already shows the next period.
			const providerPeriodEnd = new Date(Date.now() + 30 * DAY);
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 1_000,
				periodEnd: providerPeriodEnd,
			});
			expect((await consume({ userId }, 500)).ok).toBe(true);

			// The late renewal webhook for the same period is a no-op — it
			// must not reset the consumption of the healed period.
			await resetRecurringBalancesTx({
				userId,
				newPeriodEnd: providerPeriodEnd,
				newGranted: { [meterKey]: 1_000 },
			});
			const balance = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(balance).toMatchObject({
				recurringGranted: 1_000,
				recurringConsumed: 500,
				recurringPeriodEnd: providerPeriodEnd,
			});
		});

		it("never replaces a running manual recurring grant", async () => {
			await grantRecurringCreditsTx({
				userId,
				meterKey,
				amount: 50_000,
				periodEnd: new Date(Date.now() + 10 * DAY),
				reason: "manual_grant",
			});
			await consume({ userId }, 1_000);
			expect(await ensureFor({ userId })).toBe("current");
			const balance = await db.creditBalance.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(balance).toMatchObject({
				recurringGranted: 50_000,
				recurringConsumed: 1_000,
			});
			// Once its period ends the plan grant takes over.
			await db.creditBalance.updateMany({
				where: { userId, meterKey },
				data: { recurringPeriodEnd: new Date(Date.now() - 1000) },
			});
			expect(await ensureFor({ userId })).toBe("granted");
		});

		it("a manual credit package stacks on top of plan grants and is never zeroed", async () => {
			await ensureFor({ userId });
			await grantTopUpCreditsTx({
				userId,
				meterKey,
				amount: 5_000,
				reason: "manual_grant",
			});
			// The package's grant event must not count as a recurring grant.
			expect(await ensureFor({ userId })).toBe("current");
			// Period rollover regrants the plan; the package is untouched.
			await db.creditBalance.updateMany({
				where: { userId, meterKey },
				data: { recurringPeriodEnd: new Date(Date.now() - 1000) },
			});
			expect(await ensureFor({ userId })).toBe("granted");
			const result = await consume({ userId }, FREE + 2_000);
			expect(result).toMatchObject({ ok: true, source: "topup" });
			const pkg = await db.creditPackage.findFirstOrThrow({
				where: { userId, meterKey },
			});
			expect(pkg).toMatchObject({ amount: 5_000, consumed: 2_000 });
		});

		describe("free organization grants per creator", () => {
			const extraOrgs: string[] = [];
			const newOrg = async () => {
				const org = await db.organization.create({
					data: {
						id: `it_org_${runId}_${randomUUID()}`,
						name: "Integration Test Org",
						slug: `it-${randomUUID()}`,
						createdAt: new Date(),
					},
				});
				extraOrgs.push(org.id);
				return org.id;
			};
			let creatorLookups = 0;
			const ensureOrg = (
				orgId: string,
				cap: number,
				creator: string | null = userId,
			) =>
				ensurePlanRecurringCreditsTx({
					organizationId: orgId,
					meterKey,
					amount: FREE,
					periodEnd: new Date(Date.now() + 30 * DAY),
					orgGrantCap: {
						since: new Date(Date.now() - 30 * DAY),
						resolve: async () => {
							creatorLookups++;
							return creator ? { creatorUserId: creator, cap } : null;
						},
					},
				});

			// Regression: every consume of a free organization loaded the
			// creator's full entitlement before the fast path.
			it("looks the creator up only when a grant is due", async () => {
				creatorLookups = 0;
				expect(await ensureOrg(organizationId, 1)).toBe("granted");
				expect(creatorLookups).toBe(1);
				expect(await ensureOrg(organizationId, 1)).toBe("current");
				expect(await ensureOrg(organizationId, 1)).toBe("current");
				expect(creatorLookups).toBe(1);
			});

			it("an organization without a creator gets no free grant", async () => {
				const orphan = await newOrg();
				expect(await ensureOrg(orphan, 5, null)).toBe("capped");
				expect(
					await db.creditBalance.count({
						where: { organizationId: orphan, meterKey },
					}),
				).toBe(0);
			});

			afterEach(async () => {
				await db.organization.deleteMany({ where: { id: { in: extraOrgs } } });
				extraOrgs.length = 0;
			});

			it("delete + recreate does not yield new free credits beyond the cap", async () => {
				expect(await ensureOrg(organizationId, 1)).toBe("granted");
				// Same org again: its own grant does not count against it.
				expect(await ensureOrg(organizationId, 1)).toBe("current");

				const second = await newOrg();
				expect(await ensureOrg(second, 1)).toBe("capped");

				// Delete the first org — the grant event keeps the creator.
				await db.organization.delete({ where: { id: organizationId } });
				const third = await newOrg();
				expect(await ensureOrg(third, 1)).toBe("capped");
				expect(
					await db.creditBalance.count({
						where: { organizationId: { in: [second, third] }, meterKey },
					}),
				).toBe(0);

				// A higher cap (e.g. a paid creator) allows the next one.
				expect(await ensureOrg(third, 2)).toBe("granted");
			});

			it("parallel grants for two new orgs of one creator respect the cap", async () => {
				const a = await newOrg();
				const b = await newOrg();
				const results = await Promise.all([ensureOrg(a, 1), ensureOrg(b, 1)]);
				expect(results.sort()).toEqual(["capped", "granted"]);
				expect(
					await db.creditEvent.count({
						where: { meterKey, source: PLAN_GRANT_SOURCE },
					}),
				).toBe(1);
			});
		});
	},
);
