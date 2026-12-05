import { z } from "zod";
import { db } from "../client";
import type { CreditBalance, CreditEvent, Prisma } from "../generated/client";
import {
	type MemberAllocation,
	memberLimits,
	readMemberUsage,
	recordMemberConsumeTx,
} from "./credit-member-usage";
import { assertSingleOwner } from "./owner";
import { isUniqueViolation, withSerializationRetry } from "./transaction";

/**
 * Re-run a transaction when a unique index rejects a concurrent
 * first-touch insert. The retry re-reads the winner's row and takes
 * the update path instead.
 */
const withUniqueViolationRetry = async <T>(
	fn: () => Promise<T>,
): Promise<T> => {
	const maxAttempts = 3;
	for (let attempt = 1; ; attempt++) {
		try {
			return await fn();
		} catch (err) {
			if (!isUniqueViolation(err) || attempt >= maxAttempts) throw err;
		}
	}
};

/**
 * Owner where clause for polymorphic credit tables. ANDs both columns
 * so a lookup for one owner can never match the other owner's rows
 * (or orphan rows). Exactly one of userId/organizationId should be
 * set — every write path checks it with assertSingleOwner().
 */
const ownerWhere = (
	userId?: string | null,
	organizationId?: string | null,
) => ({
	userId: userId ?? null,
	organizationId: organizationId ?? null,
});

export const getCreditBalance = (params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
}) =>
	db.creditBalance.findFirst({
		where: {
			...ownerWhere(params.userId, params.organizationId),
			meterKey: params.meterKey,
		},
	});

export const getCreditBalancesForUser = (userId: string) =>
	db.creditBalance.findMany({
		where: { userId },
		orderBy: { meterKey: "asc" },
	});

export const getCreditBalancesForOrganization = (organizationId: string) =>
	db.creditBalance.findMany({
		where: { organizationId },
		orderBy: { meterKey: "asc" },
	});

/**
 * Order packages are spent in: explicit `priority` first (lower first),
 * then the one expiring soonest — a never-expiring package last — then
 * the oldest. Without a custom priority, credits that would expire are
 * spent before credits that keep.
 */
export const PACKAGE_SPEND_ORDER: Prisma.CreditPackageOrderByWithRelationInput[] =
	[
		{ priority: "asc" },
		{ expiresAt: { sort: "asc", nulls: "last" } },
		{ createdAt: "asc" },
	];

// ─── Transactional operations ───────────────────────────────────────────────
// These wrap multi-step credit operations in db.$transaction() so callers
// never need direct access to the db client.

export type ConsumeCreditsTxResult = {
	ok: boolean;
	consumed: number;
	remaining: number;
	source: "recurring" | "topup" | "overage" | "unlimited";
	/**
	 * `credits_exceeded`: the owner's credits do not cover the amount;
	 * `member_limit_exceeded`: the acting member's cap or included share
	 * ("perMember" + "block") does not.
	 */
	error?: "credits_exceeded" | "member_limit_exceeded";
	deduplicated?: boolean;
};

/**
 * P2002 raised by the partial unique indexes
 * credit_event_user_idempotency_key /
 * credit_event_organization_idempotency_key. The indexes are not in the
 * Prisma schema, so the error surfaces with the constraint or column names
 * in meta.target/message — match on those rather than assuming every P2002
 * inside consume is a dedup hit.
 */
const isIdempotencyViolation = (err: unknown): boolean => {
	if (!isUniqueViolation(err)) return false;
	const target = (err as { meta?: { target?: unknown } }).meta?.target;
	const haystack = `${String(target)} ${
		err instanceof Error ? err.message : ""
	}`;
	return (
		haystack.includes("idempotencyKey") ||
		haystack.includes("credit_event_user_idempotency") ||
		haystack.includes("credit_event_organization_idempotency")
	);
};

/**
 * Control-flow signal thrown by the wrapped credit-event insert when the
 * idempotency index rejects a duplicate consume. Escapes the transaction
 * (rolling back the debit) so the outer catch can answer from the
 * already-committed winner instead of retrying a guaranteed conflict.
 */
class CreditEventDedupSignal extends Error {}

/**
 * P2002 raised by the partial unique index
 * credit_package_purchaseId_key. The index is not in the Prisma schema,
 * so the error surfaces with the constraint or column name in
 * meta.target/message — same shape as isIdempotencyViolation. Only a
 * violation targeting purchaseId is a duplicate top-up; any other P2002
 * is a real conflict and must propagate.
 */
const isPurchaseIdViolation = (err: unknown): boolean => {
	if (!isUniqueViolation(err)) return false;
	const target = (err as { meta?: { target?: unknown } }).meta?.target;
	const haystack = `${String(target)} ${
		err instanceof Error ? err.message : ""
	}`;
	return (
		haystack.includes("purchaseId") ||
		haystack.includes("credit_package_purchase")
	);
};

/**
 * Reserved metadata key on the keyed credit event: stores the result of
 * the original consume so a redelivery can replay the exact response.
 * Namespaced with a leading "__" to avoid collisions with user metadata.
 */
const DEDUP_METADATA_KEY = "__dedup";

const DedupSnapshotSchema = z.object({
	consumed: z.number(),
	remaining: z.number(),
	source: z.enum(["recurring", "topup", "overage", "unlimited"]),
});
type DedupSnapshot = z.infer<typeof DedupSnapshotSchema>;

/**
 * Replay a previously committed consume from the result snapshot stored on
 * the keyed event. Throws when the winner row or its snapshot is missing or
 * unparseable — a dedup hit must never report a debit that cannot be
 * proven.
 */
const toDeduplicatedResult = (
	event: Pick<CreditEvent, "metadata"> | null,
): ConsumeCreditsTxResult => {
	const metadata = event?.metadata;
	const raw =
		metadata && typeof metadata === "object" && !Array.isArray(metadata)
			? (metadata as Record<string, unknown>)[DEDUP_METADATA_KEY]
			: undefined;
	const parsed = DedupSnapshotSchema.safeParse(raw);
	if (!parsed.success) {
		throw new Error(
			"consume idempotency conflict: committed event has no result snapshot",
		);
	}
	return { ok: true, ...parsed.data, deduplicated: true };
};

/** `CreditEvent.source` (and reason) of a lazy plan grant — ensurePlanRecurringCreditsTx. */
export const PLAN_GRANT_SOURCE = "plan_grant";
/** `CreditEvent.reason` of a provider-subscription grant (grantRecurringCreditsTx default). */
export const SUBSCRIPTION_GRANT_REASON = "subscription_grant";
/** `CreditEvent.reason` of a top-up purchase grant (grantTopUpCreditsTx default). */
export const TOPUP_PURCHASE_REASON = "topup_purchase";

/**
 * Who set the current recurring period of a balance, read from the newest
 * recurring lifecycle event (grant, period reset, revoke — never top-up
 * packages or consumption):
 * - "plan": a lazy plan grant (free / lifetime plan, ensurePlanCredits)
 * - "subscription": the provider sync (activation grant, renewal, revoke)
 * - "manual": a recurring grant with any other reason — an operator's
 *   manual grant, never replaced while its period runs
 * - "none": no lifecycle event (e.g. an empty first-touch row)
 */
export type RecurringGrantOrigin = "plan" | "subscription" | "manual" | "none";

type DbClient = Prisma.TransactionClient | typeof db;

export const getRecurringGrantOrigin = async (
	client: DbClient,
	params: {
		userId?: string | null;
		organizationId?: string | null;
		meterKey: string;
	},
): Promise<RecurringGrantOrigin> => {
	const event = await client.creditEvent.findFirst({
		where: {
			...ownerWhere(params.userId, params.organizationId),
			meterKey: params.meterKey,
			packageId: null,
			OR: [
				{ source: PLAN_GRANT_SOURCE },
				{
					source: "admin_grant",
					reason: { not: TOPUP_PURCHASE_REASON },
				},
				{ source: "reset" },
			],
		},
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		select: { source: true, reason: true },
	});
	if (!event) return "none";
	if (event.source === PLAN_GRANT_SOURCE) return "plan";
	if (event.source === "reset") return "subscription";
	// Pre-release plan grants were written as admin_grant/plan_grant.
	if (event.reason === PLAN_GRANT_SOURCE) return "plan";
	return event.reason === SUBSCRIPTION_GRANT_REASON ? "subscription" : "manual";
};

/**
 * Whether a recurring balance is spendable at `now`: strictly inside its
 * period. An ended period is over — it waits for its renewal (subscription
 * webhook, self-heal or ensurePlanCredits); there is no grace.
 */
export const isRecurringPeriodLive = (
	periodEnd: Date | null,
	now: Date,
): boolean => periodEnd === null || periodEnd.getTime() > now.getTime();

export const consumeCreditsTx = async (params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	reason: string;
	metadata?: Record<string, unknown>;
	allowOverage: boolean;
	idempotencyKey?: string;
	/**
	 * Who spent the credits (`CreditEvent.actorUserId`) — the acting member
	 * on an org-owned consume. Attribution only; never an owner.
	 */
	actorUserId?: string;
	/**
	 * The owner's plan grants this meter "unlimited": record the usage as
	 * one `source: "unlimited"` event and never touch or check a balance.
	 */
	unlimited?: boolean;
	/**
	 * Org-owned consume by a member: apply the meter's member allocation
	 * (cap, included share) and count the spend on the member's
	 * `CreditMemberUsage` row in the same transaction.
	 */
	member?: MemberAllocation;
}): Promise<ConsumeCreditsTxResult> => {
	assertSingleOwner(params);
	const {
		userId,
		organizationId,
		meterKey,
		amount,
		reason,
		metadata,
		allowOverage,
		idempotencyKey,
		unlimited,
		actorUserId,
	} = params;
	const memberAllocation = organizationId ? params.member : undefined;

	try {
		return await withUniqueViolationRetry(() =>
			db.$transaction(async (tx) => {
				const owner = ownerWhere(userId, organizationId);

				// Dedup fast-path: a sequentially redelivered consume finds the
				// keyed event committed by the first delivery and replays its
				// recorded result without debiting. The partial unique indexes
				// still guard the concurrent race below.
				if (idempotencyKey) {
					const keyedEvent = await tx.creditEvent.findFirst({
						where: { ...owner, meterKey, idempotencyKey },
					});
					if (keyedEvent) return toDeduplicatedResult(keyedEvent);
				}

				if (unlimited) {
					// `remaining` carries no meaning for an unlimited meter.
					const snapshot: DedupSnapshot = {
						consumed: amount,
						remaining: 0,
						source: "unlimited",
					};
					await tx.creditEvent
						.create({
							data: {
								userId: userId ?? null,
								organizationId: organizationId ?? null,
								meterKey,
								amount,
								source: "unlimited",
								reason,
								actorUserId: actorUserId ?? null,
								idempotencyKey: idempotencyKey ?? null,
								metadata: (idempotencyKey
									? { ...(metadata ?? {}), [DEDUP_METADATA_KEY]: snapshot }
									: (metadata ?? null)) as Prisma.InputJsonValue,
							},
						})
						.catch((err: unknown) => {
							if (idempotencyKey && isIdempotencyViolation(err)) {
								throw new CreditEventDedupSignal();
							}
							throw err;
						});
					return { ok: true, ...snapshot };
				}

				let balance = await tx.creditBalance.findFirst({
					where: { ...owner, meterKey },
				});
				if (!balance) {
					// First touch — the partial unique indexes make this insert
					// race-safe; a P2002 here is retried by withUniqueViolationRetry.
					balance = await tx.creditBalance.create({
						data: {
							userId: userId ?? null,
							organizationId: organizationId ?? null,
							meterKey,
							recurringGranted: 0,
							recurringConsumed: 0,
							recurringPeriodEnd: new Date(
								Date.now() + 30 * 24 * 60 * 60 * 1000,
							),
						},
					});
				}

				const packages = await tx.creditPackage.findMany({
					where: {
						AND: [
							owner,
							{ meterKey },
							{ revokedAt: null },
							{
								OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
							},
						],
					},
					orderBy: PACKAGE_SPEND_ORDER,
				});
				const activePackages = packages.filter(
					(p) => p.amount - p.consumed > 0,
				);

				// A recurring balance is spendable only inside its period — an
				// ended period is over until its renewal (subscription webhook,
				// self-heal or ensurePlanCredits).
				const now = new Date();
				const recurringRemaining = isRecurringPeriodLive(
					balance.recurringPeriodEnd,
					now,
				)
					? Math.max(0, balance.recurringGranted - balance.recurringConsumed)
					: 0;
				const topupRemaining = activePackages.reduce(
					(sum, p) => sum + (p.amount - p.consumed),
					0,
				);

				// Org member allocation: the member's share of the recurring
				// pool and a hard limit (cap / "block" beyond the share).
				const member =
					memberAllocation && organizationId
						? await (async () => {
								const read = await readMemberUsage(tx, {
									organizationId,
									userId: memberAllocation.userId,
									meterKey,
									periodEnd: balance.recurringPeriodEnd,
								});
								return {
									row: read.row,
									limits: memberLimits(memberAllocation, read.snapshot),
								};
							})()
						: null;
				const recurringSpendable = member
					? Math.min(recurringRemaining, member.limits.recurringLimit)
					: recurringRemaining;
				if (member && amount > member.limits.hardLimit) {
					return {
						ok: false,
						consumed: 0,
						remaining: Math.min(
							member.limits.hardLimit,
							recurringSpendable + topupRemaining,
						),
						source: "recurring" as const,
						error: "member_limit_exceeded" as const,
					};
				}

				// Exactly one event per consume carries the idempotency key —
				// the first event insert. Keying every event would make a
				// multi-source consume violate its own unique index. The keyed
				// event's id is captured so the result snapshot can be recorded
				// on it once the final outcome is known.
				let pendingDedupKey: string | null = idempotencyKey ?? null;
				let dedupEventId: string | null = null;
				const createConsumeEvent = async (
					data: Prisma.CreditEventUncheckedCreateInput,
				) => {
					const keyForThisEvent = pendingDedupKey;
					const event = await tx.creditEvent
						.create({
							data: {
								...data,
								actorUserId: actorUserId ?? null,
								idempotencyKey: keyForThisEvent,
							},
						})
						.catch((err: unknown) => {
							if (idempotencyKey && isIdempotencyViolation(err)) {
								throw new CreditEventDedupSignal();
							}
							throw err;
						});
					if (keyForThisEvent) {
						pendingDedupKey = null;
						dedupEventId = event.id;
					}
					return event;
				};

				// Sufficiency check BEFORE any writes — returning ok:false must
				// not leave a partial debit behind.
				if (!allowOverage && amount > recurringSpendable + topupRemaining) {
					return {
						ok: false,
						consumed: 0,
						remaining: recurringSpendable + topupRemaining,
						source: "recurring" as const,
						error: "credits_exceeded" as const,
					};
				}

				let remainingToConsume = amount;
				let recurringDebit = 0;
				let topupDebit = 0;
				let overageDebit = 0;

				// 1. Consume from recurring first
				if (recurringSpendable > 0 && remainingToConsume > 0) {
					const fromRecurring = Math.min(
						recurringSpendable,
						remainingToConsume,
					);
					// Use conditional updateMany to prevent double-spend race condition
					const result = await tx.creditBalance.updateMany({
						where: {
							id: balance.id,
							recurringConsumed: {
								lte: balance.recurringGranted - fromRecurring,
							},
						},
						data: { recurringConsumed: { increment: fromRecurring } },
					});
					if (result.count === 0) {
						throw new Error("Insufficient credits (concurrent consume)");
					}
					await createConsumeEvent({
						userId: userId ?? null,
						organizationId: organizationId ?? null,
						meterKey,
						amount: fromRecurring,
						source: "recurring",
						reason,
						metadata: (metadata ?? null) as Prisma.InputJsonValue,
					});
					recurringDebit = fromRecurring;
					remainingToConsume -= fromRecurring;
				}

				// 2. Consume from top-up packages
				for (const pkg of activePackages) {
					if (remainingToConsume <= 0) break;
					const fromPkg = Math.min(
						pkg.amount - pkg.consumed,
						remainingToConsume,
					);
					// Use conditional updateMany to prevent double-spend race condition
					// Re-checked on the row: a package revoked or expired since the
					// read above (refund, dispute) must not be spent.
					const result = await tx.creditPackage.updateMany({
						where: {
							id: pkg.id,
							consumed: { lte: pkg.amount - fromPkg },
							revokedAt: null,
							OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
						},
						data: {
							consumed: { increment: fromPkg },
						},
					});
					if (result.count === 0) {
						throw new Error(
							"Insufficient credits (concurrent consume from package)",
						);
					}
					// The debit now holds the row lock. A revoke that won the race
					// has committed its expiry; a timestamp taken before the lock
					// would still pass it — so check again with a fresh one.
					const debited = await tx.creditPackage.findUniqueOrThrow({
						where: { id: pkg.id },
						select: { expiresAt: true, revokedAt: true },
					});
					if (
						debited.revokedAt !== null ||
						(debited.expiresAt !== null && debited.expiresAt <= new Date())
					) {
						throw new Error(
							"Insufficient credits (package expired during consume)",
						);
					}
					await createConsumeEvent({
						userId: userId ?? null,
						organizationId: organizationId ?? null,
						meterKey,
						amount: fromPkg,
						source: "topup",
						packageId: pkg.id,
						reason,
						metadata: (metadata ?? null) as Prisma.InputJsonValue,
					});
					topupDebit += fromPkg;
					remainingToConsume -= fromPkg;
				}

				// 3. Overage
				if (remainingToConsume > 0 && allowOverage) {
					await tx.creditBalance.update({
						where: { id: balance.id },
						data: { recurringConsumed: { increment: remainingToConsume } },
					});
					await createConsumeEvent({
						userId: userId ?? null,
						organizationId: organizationId ?? null,
						meterKey,
						amount: remainingToConsume,
						source: "overage",
						reason,
						metadata: (metadata ?? null) as Prisma.InputJsonValue,
					});
					overageDebit = remainingToConsume;
					remainingToConsume = 0;
				}

				// Unreachable under the upfront sufficiency check — if a
				// concurrent mutation slipped past the conditional guards above,
				// roll back the whole transaction rather than commit a partial
				// debit.
				if (remainingToConsume > 0) {
					throw new Error("Insufficient credits (concurrent consume)");
				}

				// `remaining`/`source` are best-effort snapshot values
				// computed from the pre-debit reads — a concurrent consume
				// committed after our snapshot can make them stale. They
				// describe the state this transaction observed, not a
				// guaranteed current balance.
				if (member && organizationId && memberAllocation) {
					await recordMemberConsumeTx(tx, {
						organizationId,
						userId: memberAllocation.userId,
						meterKey,
						periodEnd: balance.recurringPeriodEnd,
						amount,
						limits: member.limits,
						row: member.row,
					});
				}

				const poolRemaining =
					Math.max(0, recurringSpendable - recurringDebit - overageDebit) +
					(topupRemaining - topupDebit);
				const remaining = member
					? Math.min(
							poolRemaining,
							Math.max(0, member.limits.hardLimit - amount),
						)
					: poolRemaining;
				const source =
					amount <= recurringSpendable
						? ("recurring" as const)
						: amount <= recurringSpendable + topupRemaining
							? ("topup" as const)
							: ("overage" as const);

				// Record the outcome on the keyed event so a redelivered
				// consume replays the original response verbatim. Committed in
				// the same transaction — a racing duplicate can only observe a
				// keyed event that already carries its snapshot.
				if (dedupEventId) {
					const snapshot: DedupSnapshot = {
						consumed: amount,
						remaining,
						source,
					};
					await tx.creditEvent.update({
						where: { id: dedupEventId },
						data: {
							metadata: {
								...(metadata ?? {}),
								[DEDUP_METADATA_KEY]: snapshot,
							} as Prisma.InputJsonValue,
						},
					});
				}

				return {
					ok: true,
					consumed: amount,
					remaining,
					source,
				};
			}),
		);
	} catch (err) {
		// The idempotency index rejected a concurrent duplicate consume —
		// the winner's keyed event is committed; replay its recorded result.
		// A missing event or snapshot throws rather than fabricating a debit.
		if (!(err instanceof CreditEventDedupSignal) || !idempotencyKey) {
			throw err;
		}
		const keyedEvent = await db.creditEvent.findFirst({
			where: {
				...ownerWhere(userId, organizationId),
				meterKey,
				idempotencyKey,
			},
		});
		return toDeduplicatedResult(keyedEvent);
	}
};

export const grantRecurringCreditsTx = async (params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	periodEnd: Date;
	/**
	 * Ledger reason. Default "subscription_grant" (provider sync). Any other
	 * reason marks a manual grant, which a lazy plan grant never replaces
	 * while its period runs.
	 */
	reason?: string;
}): Promise<void> => {
	assertSingleOwner(params);
	const { userId, organizationId, meterKey, amount, periodEnd } = params;
	const reason = params.reason ?? SUBSCRIPTION_GRANT_REASON;

	return withUniqueViolationRetry(() =>
		db.$transaction(async (tx) => {
			const existing = await tx.creditBalance.findFirst({
				where: {
					...ownerWhere(userId, organizationId),
					meterKey,
				},
			});

			if (existing) {
				// Compare-and-swap, same semantics as
				// resetRecurringBalancesTx: apply only for a strictly newer
				// periodEnd, or the same periodEnd carrying a different
				// grant (plan change). A stale out-of-order grant (older
				// periodEnd) never regresses recurringPeriodEnd or re-zeros
				// recurringConsumed — that would re-spend consumed credits.
				// The guard lives inside updateMany so the check is atomic,
				// not a read-then-write race. A lazy plan grant (free plan)
				// never blocks a subscription grant: it is replaced whatever
				// its period end (e.g. recovery from dunning).
				const planOwned =
					(await getRecurringGrantOrigin(tx, {
						userId,
						organizationId,
						meterKey,
					})) === "plan";
				const result = await tx.creditBalance.updateMany({
					where: planOwned
						? { id: existing.id }
						: {
								id: existing.id,
								OR: [
									{ recurringPeriodEnd: { lt: periodEnd } },
									{
										recurringPeriodEnd: periodEnd,
										recurringGranted: { not: amount },
									},
								],
							},
					data: {
						recurringGranted: amount,
						recurringConsumed: 0,
						recurringPeriodEnd: periodEnd,
					},
				});
				if (result.count === 0) return;
			} else {
				await tx.creditBalance.create({
					data: {
						userId: userId ?? null,
						organizationId: organizationId ?? null,
						meterKey,
						recurringGranted: amount,
						recurringConsumed: 0,
						recurringPeriodEnd: periodEnd,
					},
				});
			}

			await tx.creditEvent.create({
				data: {
					userId: userId ?? null,
					organizationId: organizationId ?? null,
					meterKey,
					amount,
					source: "admin_grant",
					reason,
				},
			});
		}),
	);
};

/**
 * Raise a running subscription period's recurring grant to `amount`
 * (per-seat credits after seats grew) — never lowers it, never touches
 * consumption or the period. A no-op unless the balance's period ends at
 * `periodEnd` and holds less. Returns whether it raised.
 */
export const raiseRecurringGrantTx = async (params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	periodEnd: Date;
}): Promise<boolean> => {
	assertSingleOwner(params);
	const { userId, organizationId, meterKey, amount, periodEnd } = params;
	return db.$transaction(async (tx) => {
		const balance = await tx.creditBalance.findFirst({
			where: { ...ownerWhere(userId, organizationId), meterKey },
		});
		if (
			!balance ||
			balance.recurringPeriodEnd.getTime() !== periodEnd.getTime() ||
			balance.recurringGranted >= amount
		) {
			return false;
		}
		const raised = await tx.creditBalance.updateMany({
			where: {
				id: balance.id,
				recurringPeriodEnd: periodEnd,
				recurringGranted: balance.recurringGranted,
			},
			data: { recurringGranted: amount },
		});
		if (raised.count === 0) return false;
		await tx.creditEvent.create({
			data: {
				userId: userId ?? null,
				organizationId: organizationId ?? null,
				meterKey,
				amount: amount - balance.recurringGranted,
				source: "admin_grant",
				reason: SUBSCRIPTION_GRANT_REASON,
				metadata: { seatGrowth: true },
			},
		});
		return true;
	});
};

/**
 * A provider subscription leads a meter again (e.g. a bigger manual or
 * lifetime plan ended) while the balance still holds a running lazy plan
 * grant: the subscription's grant takes it over now — its amount and
 * period — instead of waiting up to a year for the plan period to end.
 * What was spent stays spent (`recurringConsumed` is kept). Only a
 * plan-origin balance is taken over; subscription and manual grants are
 * left alone. `true` when it took over.
 */
export const takeOverPlanGrantTx = (params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	periodEnd: Date;
	now?: Date;
}): Promise<boolean> => {
	assertSingleOwner(params);
	const { userId, organizationId, meterKey, amount, periodEnd } = params;
	const now = params.now ?? new Date();
	return db.$transaction(async (tx) => {
		const balance = await tx.creditBalance.findFirst({
			where: { ...ownerWhere(userId, organizationId), meterKey },
		});
		if (!balance || !isRecurringPeriodLive(balance.recurringPeriodEnd, now)) {
			return false;
		}
		const origin = await getRecurringGrantOrigin(tx, {
			userId,
			organizationId,
			meterKey,
		});
		if (origin !== "plan") return false;
		const result = await tx.creditBalance.updateMany({
			where: {
				id: balance.id,
				recurringPeriodEnd: balance.recurringPeriodEnd,
				recurringGranted: balance.recurringGranted,
			},
			data: { recurringGranted: amount, recurringPeriodEnd: periodEnd },
		});
		if (result.count === 0) return false;
		await tx.creditEvent.create({
			data: {
				userId: userId ?? null,
				organizationId: organizationId ?? null,
				meterKey,
				amount,
				source: "admin_grant",
				reason: SUBSCRIPTION_GRANT_REASON,
			},
		});
		return true;
	});
};

export type EnsurePlanGrantResult = "granted" | "current" | "capped";

/**
 * Lazily grant the recurring credits of a plan that no subscription
 * renews (the free plan, a lifetime plan): the balance gets `amount` for
 * a fresh period ending at `periodEnd`, unless its current period still
 * runs and is either this plan's grant (same amount) or an operator's
 * manual grant. Anything else — no row, an ended period, an empty
 * first-touch row, the remains of an ended or revoked subscription — is
 * replaced. Ledger: one `source: "plan_grant"` event per period.
 *
 * `orgGrantCap` (organization owners): at most `cap` distinct
 * organizations of the creator receive a plan grant per window (events
 * since `since`, deleted organizations included — the creator and
 * organization id live in the event metadata). Over the cap → "capped",
 * nothing granted. `resolve` (creator and cap) runs only when a grant is
 * due — never on the fast path; `null` (no creator) → "capped".
 *
 * Concurrency-safe: the per-owner unique index and a compare-and-swap make
 * parallel calls grant exactly once; with `orgGrantCap` the transaction is
 * Serializable (retried on conflict), so parallel grants of one creator's
 * organizations never exceed the cap.
 */
export const ensurePlanRecurringCreditsTx = async (params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	periodEnd: Date;
	now?: Date;
	orgGrantCap?: {
		since: Date;
		resolve: () => Promise<{ creatorUserId: string; cap: number } | null>;
	};
	metadata?: Record<string, unknown>;
	/**
	 * Per-seat grants: inside a running plan period a larger `amount`
	 * (seats grew) only raises the grant by the difference — consumption
	 * and period stay; a smaller one waits for the next period. Adding and
	 * removing members never restarts a period.
	 */
	growOnly?: boolean;
}): Promise<EnsurePlanGrantResult> => {
	assertSingleOwner(params);
	const { userId, organizationId, meterKey, amount, periodEnd, orgGrantCap } =
		params;
	const now = params.now ?? new Date();
	const owner = ownerWhere(userId, organizationId);

	const isCurrent = async (client: DbClient) => {
		const balance = await client.creditBalance.findFirst({
			where: { ...owner, meterKey },
		});
		if (!balance || !isRecurringPeriodLive(balance.recurringPeriodEnd, now)) {
			return { balance, current: false };
		}
		const origin = await getRecurringGrantOrigin(client, {
			userId,
			organizationId,
			meterKey,
		});
		const current =
			origin === "manual" ||
			(origin === "plan" &&
				(params.growOnly
					? balance.recurringGranted >= amount
					: balance.recurringGranted === amount));
		return { balance, current, origin };
	};

	// Fast path without a transaction: the common call finds its period.
	if ((await isCurrent(db)).current) return "current";

	// A grant is due: only now look up who created the organization.
	let cap: { creatorUserId: string; cap: number; since: Date } | null = null;
	if (orgGrantCap && organizationId) {
		const creator = await orgGrantCap.resolve();
		if (!creator) return "capped";
		cap = { ...creator, since: orgGrantCap.since };
	}

	try {
		return await withSerializationRetry(() =>
			db.$transaction(
				async (tx): Promise<EnsurePlanGrantResult> => {
					const { balance, current, origin } = await isCurrent(tx);
					if (current) return "current";

					// Seats grew inside a running per-seat period: raise only.
					if (params.growOnly && balance && origin === "plan") {
						const raised = await tx.creditBalance.updateMany({
							where: {
								id: balance.id,
								recurringPeriodEnd: balance.recurringPeriodEnd,
								recurringGranted: balance.recurringGranted,
							},
							data: { recurringGranted: amount },
						});
						if (raised.count === 0) return "current";
						await tx.creditEvent.create({
							data: {
								userId: userId ?? null,
								organizationId: organizationId ?? null,
								meterKey,
								amount: amount - balance.recurringGranted,
								source: PLAN_GRANT_SOURCE,
								reason: PLAN_GRANT_SOURCE,
								metadata: {
									...(params.metadata ?? {}),
									seatGrowth: true,
								} as Prisma.InputJsonValue,
							},
						});
						return "granted";
					}

					if (cap) {
						const events = await tx.creditEvent.findMany({
							where: {
								source: PLAN_GRANT_SOURCE,
								meterKey,
								createdAt: { gte: cap.since },
								metadata: {
									path: ["creatorUserId"],
									equals: cap.creatorUserId,
								},
							},
							select: { metadata: true },
						});
						const otherOrgs = new Set(
							events
								.map(
									(e) =>
										(e.metadata as Record<string, unknown> | null)
											?.organizationId,
								)
								.filter(
									(id): id is string =>
										typeof id === "string" && id !== organizationId,
								),
						);
						if (otherOrgs.size >= cap.cap) return "capped";
					}

					if (balance) {
						const result = await tx.creditBalance.updateMany({
							where: {
								id: balance.id,
								recurringPeriodEnd: balance.recurringPeriodEnd,
								recurringGranted: balance.recurringGranted,
							},
							data: {
								recurringGranted: amount,
								recurringConsumed: 0,
								recurringPeriodEnd: periodEnd,
							},
						});
						if (result.count === 0) return "current";
					} else {
						await tx.creditBalance.create({
							data: {
								userId: userId ?? null,
								organizationId: organizationId ?? null,
								meterKey,
								recurringGranted: amount,
								recurringConsumed: 0,
								recurringPeriodEnd: periodEnd,
							},
						});
					}
					await tx.creditEvent.create({
						data: {
							userId: userId ?? null,
							organizationId: organizationId ?? null,
							meterKey,
							amount,
							source: PLAN_GRANT_SOURCE,
							reason: PLAN_GRANT_SOURCE,
							metadata: {
								...(params.metadata ?? {}),
								...(cap
									? { creatorUserId: cap.creatorUserId, organizationId }
									: {}),
							} as Prisma.InputJsonValue,
						},
					});
					return "granted";
				},
				// Serializable only for the per-creator cap (a read-then-insert
				// over other organizations' rows); the owner's own row is
				// guarded by the unique index and the compare-and-swap.
				cap ? { isolationLevel: "Serializable" } : undefined,
			),
		);
	} catch (err) {
		// A concurrent call inserted the row first and granted this period.
		if (isUniqueViolation(err)) return "current";
		throw err;
	}
};

export const grantTopUpCreditsTx = async (params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	expiresAt?: Date | null;
	purchaseId?: string | null;
	priority?: number;
	/** Ledger reason. Default "topup_purchase"; e.g. "manual_grant". */
	reason?: string;
	/** Manual grants: why (history label) and the note shown to the customer. */
	category?: string | null;
	customerNote?: string | null;
	/** Ledger metadata of the grant event (e.g. who granted it). */
	metadata?: Record<string, unknown>;
}): Promise<string | null> => {
	assertSingleOwner(params);
	const {
		userId,
		organizationId,
		meterKey,
		amount,
		expiresAt,
		purchaseId,
		priority,
	} = params;
	const reason = params.reason ?? TOPUP_PURCHASE_REASON;

	try {
		return await db.$transaction(async (tx) => {
			const pkg = await tx.creditPackage.create({
				data: {
					userId: userId ?? null,
					organizationId: organizationId ?? null,
					meterKey,
					amount,
					expiresAt: expiresAt ?? null,
					purchaseId: purchaseId ?? null,
					priority: priority ?? 10,
					category: params.category ?? null,
					customerNote: params.customerNote ?? null,
				},
			});

			await tx.creditEvent.create({
				data: {
					userId: userId ?? null,
					organizationId: organizationId ?? null,
					meterKey,
					amount,
					source: "admin_grant",
					reason,
					packageId: pkg.id,
					...(params.metadata && {
						metadata: params.metadata as Prisma.InputJsonValue,
					}),
				},
			});
			return pkg.id;
		});
	} catch (err) {
		// A partial unique index on credit_package(purchaseId) makes a
		// duplicate top-up grant (e.g. webhook redelivery) a no-op. Any
		// other unique violation is a real conflict — re-throw it.
		if (isPurchaseIdViolation(err)) return null;
		throw err;
	}
};

/**
 * Take back the unused rest of a manual credit grant (a package with a
 * `category`, never a purchased top-up): it expires now, `revokedAt` is
 * set and a `reset` event records the amount taken back. Consumed credits
 * stay consumed. `null` when the package is no manual grant, already
 * revoked or expired.
 */
export const revokeManualCreditPackageTx = (params: {
	packageId: string;
	reason: string;
	metadata?: Record<string, unknown>;
}): Promise<{
	packageId: string;
	userId: string | null;
	organizationId: string | null;
	meterKey: string;
	revoked: number;
} | null> =>
	db.$transaction(async (tx) => {
		const pkg = await tx.creditPackage.findUnique({
			where: { id: params.packageId },
		});
		const now = new Date();
		if (
			!pkg ||
			pkg.category === null ||
			pkg.purchaseId !== null ||
			pkg.revokedAt !== null ||
			(pkg.expiresAt !== null && pkg.expiresAt <= now)
		) {
			return null;
		}
		// Claim it in one conditional write: it waits for a consume debiting
		// the package right now, and no later debit passes its revokedAt /
		// expiry check — so the row read after the claim holds what was
		// really left.
		const updated = await tx.creditPackage.updateMany({
			where: {
				id: pkg.id,
				revokedAt: null,
				OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
			},
			data: { revokedAt: now, expiresAt: now },
		});
		if (updated.count === 0) return null;
		const claimed = await tx.creditPackage.findUniqueOrThrow({
			where: { id: pkg.id },
		});
		const revoked = Math.max(0, claimed.amount - claimed.consumed);
		if (revoked > 0) {
			await tx.creditEvent.create({
				data: {
					userId: pkg.userId,
					organizationId: pkg.organizationId,
					meterKey: pkg.meterKey,
					amount: revoked,
					source: "reset",
					reason: params.reason,
					packageId: pkg.id,
					...(params.metadata && {
						metadata: params.metadata as Prisma.InputJsonValue,
					}),
				},
			});
		}
		return {
			packageId: pkg.id,
			userId: pkg.userId,
			organizationId: pkg.organizationId,
			meterKey: pkg.meterKey,
			revoked,
		};
	});

/** An owner's manual credit grants (packages with a category), newest first. */
export const listManualCreditPackages = (params: {
	userId?: string;
	organizationId?: string;
}) => {
	assertSingleOwner(params);
	return db.creditPackage.findMany({
		where: {
			...ownerWhere(params.userId, params.organizationId),
			category: { not: null },
			purchaseId: null,
		},
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
	});
};

/** One credit package by id. */
export const getCreditPackageById = (id: string) =>
	db.creditPackage.findUnique({ where: { id } });

/**
 * Reset every recurring balance owned by the given user or org inside a
 * single transaction. Balances are fetched inside the tx so the reset
 * cannot observe a stale snapshot (TOCTOU). Returns the reset balances
 * so callers can log per-meter results.
 */
export const resetRecurringBalancesTx = (params: {
	userId?: string | null;
	organizationId?: string | null;
	newPeriodEnd: Date;
	newGranted?: Record<string, number>;
	/** Only these meters (default: every meter of the owner). */
	meterKeys?: string[];
}): Promise<CreditBalance[]> => {
	const { userId, organizationId, newPeriodEnd, newGranted, meterKeys } =
		params;

	return db.$transaction(async (tx) => {
		const balances = await tx.creditBalance.findMany({
			where: {
				...ownerWhere(userId, organizationId),
				...(meterKeys && { meterKey: { in: meterKeys } }),
			},
		});
		const reset: CreditBalance[] = [];
		for (const balance of balances) {
			const newAmount = newGranted?.[balance.meterKey];
			// A lazy plan grant (free plan while the subscription was not
			// access-gating) is replaced whatever its period end.
			const planOwned =
				(await getRecurringGrantOrigin(tx, {
					userId,
					organizationId,
					meterKey: balance.meterKey,
				})) === "plan";
			// Compare-and-swap: skip only rows that already reflect this exact
			// reset — a redelivered renewal is a no-op, but a reset carrying a
			// different grant (plan change) or a newer period still applies.
			// A stale reset (older periodEnd) never regresses the row.
			const result = await tx.creditBalance.updateMany({
				where: {
					id: balance.id,
					...(planOwned
						? {}
						: newAmount === undefined
							? { recurringPeriodEnd: { lt: newPeriodEnd } }
							: {
									OR: [
										{ recurringPeriodEnd: { lt: newPeriodEnd } },
										{
											recurringPeriodEnd: newPeriodEnd,
											recurringGranted: { not: newAmount },
										},
									],
								}),
				},
				data: {
					recurringConsumed: 0,
					recurringPeriodEnd: newPeriodEnd,
					...(newAmount !== undefined && {
						recurringGranted: newAmount,
					}),
				},
			});
			if (result.count === 0) continue;
			// Return the applied post-update values — `balance` is the
			// pre-update snapshot fetched before the CAS write.
			reset.push({
				...balance,
				recurringConsumed: 0,
				recurringPeriodEnd: newPeriodEnd,
				...(newAmount !== undefined && { recurringGranted: newAmount }),
			});
			await tx.creditEvent.create({
				data: {
					userId: userId ?? null,
					organizationId: organizationId ?? null,
					meterKey: balance.meterKey,
					amount: 0,
					source: "reset",
					reason: "period_reset",
				},
			});
		}
		return reset;
	});
};

/** Attempts per balance before a revocation gives up (concurrent consumes). */
const REVOKE_ATTEMPTS = 3;

/**
 * Revoke the unused rest of every recurring balance of one owner — after
 * a refund, a dispute or an unpaid trial end. `recurringGranted` drops to
 * what is already consumed (consumed credits stay consumed); the next
 * paid renewal grants again. The ledger records the revoked rest as a
 * debit (positive `amount`, source "reset"). A balance with nothing left is skipped, so a
 * redelivery is a no-op. Compare-and-swap per balance, re-read on a
 * concurrent consume; throws when it cannot settle, so the caller's
 * webhook delivery fails and is retried. Returns the revoked count.
 */
export const revokeRecurringBalancesTx = async (params: {
	userId?: string | null;
	organizationId?: string | null;
	reason: string;
}): Promise<number> => {
	assertSingleOwner(params);
	const { userId, organizationId, reason } = params;
	return db.$transaction(async (tx) => {
		const balances = await tx.creditBalance.findMany({
			where: ownerWhere(userId, organizationId),
		});
		let revoked = 0;
		for (const initial of balances) {
			let current: CreditBalance | null = initial;
			let settled = false;
			for (let attempt = 0; attempt < REVOKE_ATTEMPTS && current; attempt++) {
				const remaining = current.recurringGranted - current.recurringConsumed;
				if (remaining <= 0) {
					settled = true;
					break;
				}
				const result = await tx.creditBalance.updateMany({
					where: {
						id: current.id,
						recurringGranted: current.recurringGranted,
						recurringConsumed: current.recurringConsumed,
					},
					data: { recurringGranted: current.recurringConsumed },
				});
				if (result.count > 0) {
					await tx.creditEvent.create({
						data: {
							userId: userId ?? null,
							organizationId: organizationId ?? null,
							meterKey: current.meterKey,
							amount: remaining,
							source: "reset",
							reason,
						},
					});
					revoked++;
					settled = true;
					break;
				}
				current = await tx.creditBalance.findUnique({
					where: { id: current.id },
				});
			}
			if (!settled && current) {
				throw new Error(
					`revokeRecurringBalancesTx: balance ${current.id} kept changing`,
				);
			}
		}
		return revoked;
	});
};

/**
 * Revoke the unused rest of the top-up package a purchase granted (refund
 * or dispute of that purchase): the package expires now, so nothing more
 * is consumed from it. No package, or one already expired → `false`.
 */
export const revokeCreditPackageForPurchaseTx = (
	purchaseId: string,
	reason: string,
): Promise<boolean> =>
	db.$transaction(async (tx) => {
		const found = await tx.creditPackage.findFirst({ where: { purchaseId } });
		if (!found) return false;
		const now = new Date();
		// Expire it in one conditional write: it waits for a consume that is
		// debiting the package right now, and no later consume passes the
		// debit's expiry check — so the row read next holds what was
		// really left.
		const claimed = await tx.creditPackage.updateMany({
			where: {
				id: found.id,
				OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
			},
			data: { expiresAt: now },
		});
		if (claimed.count === 0) return false;
		const pkg = await tx.creditPackage.findUniqueOrThrow({
			where: { id: found.id },
		});
		const remaining = pkg.amount - pkg.consumed;
		if (remaining > 0) {
			await tx.creditEvent.create({
				data: {
					userId: pkg.userId,
					organizationId: pkg.organizationId,
					meterKey: pkg.meterKey,
					amount: remaining,
					source: "reset",
					reason,
					packageId: pkg.id,
				},
			});
		}
		return true;
	});

/** Category and customer note of the given packages (credit history labels). */
export const getCreditPackageLabels = (ids: readonly string[]) =>
	ids.length === 0
		? Promise.resolve([])
		: db.creditPackage.findMany({
				where: { id: { in: [...ids] } },
				select: { id: true, category: true, customerNote: true },
			});
