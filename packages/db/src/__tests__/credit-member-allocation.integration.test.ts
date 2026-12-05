import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	consumeCreditsTx,
	ensurePlanRecurringCreditsTx,
	grantRecurringCreditsTx,
	grantTopUpCreditsTx,
	raiseRecurringGrantTx,
} from "../../prisma/queries/credit-balance";
import {
	type MemberAllocation,
	updateCreditMemberAllowance,
} from "../../prisma/queries/credit-member-usage";

const DAY_MS = 24 * 60 * 60 * 1000;

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"org credit allocation per member (integration)",
	() => {
		const runId = randomUUID();
		const meterKey = `it_alloc_${runId}`;
		let organizationId: string;
		let ada: string;
		let bob: string;
		const periodEnd = new Date(Date.now() + 20 * DAY_MS);

		beforeEach(async () => {
			const mk = (name: string) =>
				db.user.create({
					data: {
						id: `it_user_${runId}_${randomUUID()}`,
						name,
						email: `it-${randomUUID()}@example.com`,
					},
				});
			ada = (await mk("Ada")).id;
			bob = (await mk("Bob")).id;
			organizationId = (
				await db.organization.create({
					data: {
						id: `it_org_${runId}_${randomUUID()}`,
						name: "Alloc Org",
						slug: `it-${randomUUID()}`,
						createdAt: new Date(),
					},
				})
			).id;
			await grantRecurringCreditsTx({
				organizationId,
				meterKey,
				amount: 1_000,
				periodEnd,
			});
		});

		afterEach(async () => {
			await db.creditMemberUsage.deleteMany({ where: { meterKey } });
			await db.creditEvent.deleteMany({ where: { meterKey } });
			await db.creditPackage.deleteMany({ where: { meterKey } });
			await db.creditBalance.deleteMany({ where: { meterKey } });
			await db.organization.deleteMany({ where: { id: organizationId } });
			await db.user.deleteMany({ where: { id: { in: [ada, bob] } } });
		});

		const consume = (
			userId: string,
			amount: number,
			member: Omit<MemberAllocation, "userId">,
			allowOverage = false,
		) =>
			consumeCreditsTx({
				organizationId,
				meterKey,
				amount,
				reason: "it",
				allowOverage,
				actorUserId: userId,
				member: { userId, ...member },
			});

		const usage = (userId: string) =>
			db.creditMemberUsage.findUnique({
				where: {
					organizationId_userId_meterKey: { organizationId, userId, meterKey },
				},
			});

		const POOL = {
			allocation: "pool",
			beyondIncluded: "block",
			included: 0,
			caps: true,
		} as const;
		const PER_MEMBER_BLOCK = {
			allocation: "perMember",
			beyondIncluded: "block",
			included: 300,
			caps: true,
		} as const;
		const PER_MEMBER_SHARED = {
			...PER_MEMBER_BLOCK,
			beyondIncluded: "shared",
		} as const;

		it("pool: every member spends the org's credits and is counted per member", async () => {
			expect((await consume(ada, 600, POOL)).ok).toBe(true);
			expect((await consume(bob, 400, POOL)).ok).toBe(true);
			expect((await consume(bob, 1, POOL)).error).toBe("credits_exceeded");
			expect((await usage(ada))?.consumed).toBe(600);
			expect((await usage(bob))?.consumed).toBe(400);
		});

		it("a cap stops one member while the pool still has credits, in either mode", async () => {
			await updateCreditMemberAllowance({
				organizationId,
				userId: ada,
				meterKey,
				periodEnd,
				defaultIncluded: 0,
				cap: 100,
			});
			expect((await consume(ada, 100, POOL)).ok).toBe(true);
			const blocked = await consume(ada, 1, POOL);
			expect(blocked).toMatchObject({
				ok: false,
				error: "member_limit_exceeded",
			});
			// Overage never lifts a member cap.
			expect((await consume(ada, 1, POOL, true)).ok).toBe(false);
			expect((await consume(bob, 500, POOL)).ok).toBe(true);
			expect((await usage(ada))?.consumed).toBe(100);
		});

		it("perMember + block: each member stops at the share; the pool is not drained by one member", async () => {
			expect((await consume(ada, 300, PER_MEMBER_BLOCK)).ok).toBe(true);
			expect((await consume(ada, 1, PER_MEMBER_BLOCK)).error).toBe(
				"member_limit_exceeded",
			);
			expect((await consume(bob, 250, PER_MEMBER_BLOCK)).ok).toBe(true);
			const balance = await db.creditBalance.findFirst({
				where: { organizationId, meterKey },
			});
			expect(balance?.recurringConsumed).toBe(550);
		});

		it("perMember + shared: beyond the share a member spends the pool, then top-ups, then overage", async () => {
			expect((await consume(ada, 300, PER_MEMBER_SHARED)).ok).toBe(true);
			// Past the share: what is left of the pool comes first.
			expect(await consume(ada, 600, PER_MEMBER_SHARED)).toMatchObject({
				ok: true,
				source: "recurring",
			});
			await grantTopUpCreditsTx({
				organizationId,
				meterKey,
				amount: 50,
				expiresAt: null,
			});
			// The last 100 of the pool, then 50 from the top-up.
			const mixed = await consume(ada, 150, PER_MEMBER_SHARED);
			expect(mixed.ok).toBe(true);
			const balance = await db.creditBalance.findFirst({
				where: { organizationId, meterKey },
			});
			expect(balance?.recurringConsumed).toBe(1_000);
			expect((await usage(ada))?.consumed).toBe(1_050);
			// Nothing left and no overage allowed: blocked.
			expect((await consume(ada, 1, PER_MEMBER_SHARED)).error).toBe(
				"credits_exceeded",
			);
		});

		// Regression: past the share with no top-ups, an overage-allowed
		// consume was recorded as overage while the pool still had credits.
		it("perMember + shared: overage only once the pool is used up", async () => {
			expect((await consume(ada, 300, PER_MEMBER_SHARED)).ok).toBe(true);
			const beyond = await consume(ada, 100, PER_MEMBER_SHARED, true);
			expect(beyond).toMatchObject({ ok: true, source: "recurring" });
			expect(
				await db.creditEvent.count({ where: { meterKey, source: "overage" } }),
			).toBe(0);
			await consume(bob, 600, PER_MEMBER_SHARED, true);
			const over = await consume(ada, 50, PER_MEMBER_SHARED, true);
			expect(over).toMatchObject({ ok: true, source: "overage" });
		});

		it("give more raises a member's share for the current period only; a new period resets it", async () => {
			await consume(ada, 300, PER_MEMBER_BLOCK);
			await updateCreditMemberAllowance({
				organizationId,
				userId: ada,
				meterKey,
				periodEnd,
				defaultIncluded: 300,
				included: 500,
			});
			expect((await consume(ada, 200, PER_MEMBER_BLOCK)).ok).toBe(true);
			expect((await consume(ada, 1, PER_MEMBER_BLOCK)).ok).toBe(false);

			// Next period: consumption and the raised share reset, a cap stays.
			await updateCreditMemberAllowance({
				organizationId,
				userId: ada,
				meterKey,
				periodEnd,
				defaultIncluded: 300,
				cap: 1_000,
			});
			const next = new Date(periodEnd.getTime() + 30 * DAY_MS);
			await grantRecurringCreditsTx({
				organizationId,
				meterKey,
				amount: 1_000,
				periodEnd: next,
			});
			expect((await consume(ada, 300, PER_MEMBER_BLOCK)).ok).toBe(true);
			expect((await consume(ada, 1, PER_MEMBER_BLOCK)).ok).toBe(false);
			expect(await usage(ada)).toMatchObject({
				consumed: 300,
				extra: 0,
				cap: 1_000,
			});
		});

		// Regression: the share was frozen at a member's first consume, so a
		// member who started early kept a bigger share after seats joined.
		it("the share follows the live default: seats joining mid-period shrink it for everyone", async () => {
			const twoSeats = { ...PER_MEMBER_BLOCK, included: 500 };
			expect((await consume(ada, 100, twoSeats)).ok).toBe(true);
			// A third member joins: the default share is now 333.
			const threeSeats = { ...PER_MEMBER_BLOCK, included: 333 };
			expect((await consume(ada, 233, threeSeats)).ok).toBe(true);
			expect((await consume(ada, 1, threeSeats)).error).toBe(
				"member_limit_exceeded",
			);
			// The late joiner gets the same share.
			expect((await consume(bob, 333, threeSeats)).ok).toBe(true);
			expect((await consume(bob, 1, threeSeats)).ok).toBe(false);
			// Only the admin's extra is stored, on top of the live default.
			await updateCreditMemberAllowance({
				organizationId,
				userId: ada,
				meterKey,
				periodEnd,
				defaultIncluded: 333,
				included: 400,
			});
			expect((await usage(ada))?.extra).toBe(67);
			expect((await consume(ada, 67, threeSeats)).ok).toBe(true);
		});

		// Regression: the allowance update wrote back the consumed value it
		// read — a consume committing in between was lost (cap bypass).
		it("allowance updates never lose a concurrent consume", async () => {
			await consume(ada, 1, POOL);
			let okTotal = 1;
			for (let round = 0; round < 6; round++) {
				await Promise.all([
					...Array.from({ length: 12 }, async () => {
						const result = await consume(ada, 1, POOL).catch(() => null);
						if (result?.ok) okTotal += 1;
					}),
					...Array.from({ length: 12 }, (_v, i) =>
						updateCreditMemberAllowance({
							organizationId,
							userId: ada,
							meterKey,
							periodEnd,
							defaultIncluded: 0,
							cap: 900 + i,
						}),
					),
				]);
			}
			expect((await usage(ada))?.consumed).toBe(okTotal);
			const events = await db.creditEvent.aggregate({
				where: { meterKey, actorUserId: ada, amount: { gt: 0 } },
				_sum: { amount: true },
			});
			expect(events._sum.amount).toBe(okTotal);
		});

		it("concurrent consumes of one member never pass the cap together", async () => {
			await updateCreditMemberAllowance({
				organizationId,
				userId: ada,
				meterKey,
				periodEnd,
				defaultIncluded: 0,
				cap: 100,
			});
			await consume(ada, 1, POOL);
			const results = await Promise.allSettled(
				Array.from({ length: 6 }, () => consume(ada, 30, POOL)),
			);
			const ok = results.filter(
				(r) => r.status === "fulfilled" && r.value.ok,
			).length;
			expect(ok).toBeLessThanOrEqual(3);
			expect((await usage(ada))?.consumed).toBeLessThanOrEqual(100);
		});

		it("seat growth raises a running period's grant without resetting consumption", async () => {
			await consume(ada, 400, POOL);
			expect(
				await raiseRecurringGrantTx({
					organizationId,
					meterKey,
					amount: 1_500,
					periodEnd,
				}),
			).toBe(true);
			// Never lowers.
			expect(
				await raiseRecurringGrantTx({
					organizationId,
					meterKey,
					amount: 900,
					periodEnd,
				}),
			).toBe(false);
			const balance = await db.creditBalance.findFirst({
				where: { organizationId, meterKey },
			});
			expect(balance).toMatchObject({
				recurringGranted: 1_500,
				recurringConsumed: 400,
			});
			expect(balance?.recurringPeriodEnd.getTime()).toBe(periodEnd.getTime());
		});

		it("growOnly plan grants: more seats raise the grant, fewer seats wait for the next period", async () => {
			await db.creditBalance.deleteMany({ where: { meterKey } });
			const end = new Date(Date.now() + 30 * DAY_MS);
			const grant = (amount: number) =>
				ensurePlanRecurringCreditsTx({
					organizationId,
					meterKey,
					amount,
					periodEnd: end,
					growOnly: true,
				});
			expect(await grant(200)).toBe("granted");
			await consume(ada, 150, POOL);
			expect(await grant(300)).toBe("granted");
			expect(await grant(100)).toBe("current");
			const balance = await db.creditBalance.findFirst({
				where: { organizationId, meterKey },
			});
			expect(balance).toMatchObject({
				recurringGranted: 300,
				recurringConsumed: 150,
			});
		});
	},
);
