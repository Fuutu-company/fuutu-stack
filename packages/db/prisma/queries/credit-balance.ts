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

/** Retries when a unique index rejects a concurrent first-touch insert; the retry takes the update path. */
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

/** ANDs both owner columns so a lookup can never match another owner's (or orphan) rows. */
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

/** Spend order: `priority` (lower first), then soonest expiry (never-expiring last), then oldest. */
export const PACKAGE_SPEND_ORDER: Prisma.CreditPackageOrderByWithRelationInput[] =
	[
		{ priority: "asc" },
		{ expiresAt: { sort: "asc", nulls: "last" } },
		{ createdAt: "asc" },
	];

export type ConsumeCreditsTxResult = {
	ok: boolean;
	consumed: number;
	remaining: number;
	source: "recurring" | "topup" | "overage" | "unlimited";
	/** `credits_exceeded`: owner balance too low; `member_limit_exceeded`: member cap or share hit. */
	error?: "credits_exceeded" | "member_limit_exceeded";
	deduplicated?: boolean;
};

// The idempotency indexes are not in the Prisma schema, so match on meta.target/message:
// not every P2002 inside consume is a dedup hit.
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

/** Thrown on a duplicate consume to roll back the debit and replay the committed winner. */
class CreditEventDedupSignal extends Error {}

// Only a P2002 on purchaseId is a duplicate top-up; any other must propagate.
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

/** Metadata key holding the original consume result for replay. */
const DEDUP_METADATA_KEY = "__dedup";

const DedupSnapshotSchema = z.object({
	consumed: z.number(),
	remaining: z.number(),
	source: z.enum(["recurring", "topup", "overage", "unlimited"]),
});
type DedupSnapshot = z.infer<typeof DedupSnapshotSchema>;

// Throws when the winner or its snapshot is missing: a dedup hit must never report an unproven debit.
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

/** `CreditEvent.source` and reason of a lazy plan grant. */
export const PLAN_GRANT_SOURCE = "plan_grant";
/** `CreditEvent.reason` of a provider-subscription grant. */
export const SUBSCRIPTION_GRANT_REASON = "subscription_grant";
/** `CreditEvent.reason` of a top-up purchase grant. */
export const TOPUP_PURCHASE_REASON = "topup_purchase";

/** Who set the balance's current recurring period; "manual" grants are never replaced while they run. */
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
	// Legacy plan grants were written as admin_grant/plan_grant.
	if (event.reason === PLAN_GRANT_SOURCE) return "plan";
	return event.reason === SUBSCRIPTION_GRANT_REASON ? "subscription" : "manual";
};

/** A recurring balance is spendable only strictly inside its period; there is no grace. */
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
	/** Acting member on an org-owned consume (attribution only). */
	actorUserId?: string;
	/** Unlimited meter: record one `source: "unlimited"` event, never touch a balance. */
	unlimited?: boolean;
	/** Org consume by a member: apply the member allocation and count it on `CreditMemberUsage`. */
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

				// Dedup fast path for sequential redeliveries; the unique indexes guard the concurrent race.
				if (idempotencyKey) {
					const keyedEvent = await tx.creditEvent.findFirst({
						where: { ...owner, meterKey, idempotencyKey },
					});
					if (keyedEvent) return toDeduplicatedResult(keyedEvent);
				}

				if (unlimited) {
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
					// First touch: a P2002 here is retried by withUniqueViolationRetry.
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

				// Only the first event insert carries the key: keying every event would make
				// a multi-source consume violate its own unique index.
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

				// Check before any write so ok:false never leaves a partial debit.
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

				if (recurringSpendable > 0 && remainingToConsume > 0) {
					const fromRecurring = Math.min(
						recurringSpendable,
						remainingToConsume,
					);
					// Conditional updateMany prevents a double-spend race.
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

				for (const pkg of activePackages) {
					if (remainingToConsume <= 0) break;
					const fromPkg = Math.min(
						pkg.amount - pkg.consumed,
						remainingToConsume,
					);
					// Conditional updateMany prevents a double-spend; re-checks revoke/expiry on the row.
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
					// The debit holds the row lock now; re-check expiry with a fresh timestamp
					// so a revoke that won the race is not spent.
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

				// A concurrent mutation slipped past the guards: roll back rather than commit a partial debit.
				if (remainingToConsume > 0) {
					throw new Error("Insufficient credits (concurrent consume)");
				}

				// `remaining`/`source` describe the pre-debit snapshot and may be stale.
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

				// Same transaction, so a racing duplicate only sees a keyed event that has its snapshot.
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
	/** Ledger reason (default "subscription_grant"); any other reason marks a manual grant. */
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
				// Atomic compare-and-swap: a stale grant (older periodEnd) must never re-zero
				// recurringConsumed. A lazy plan grant never blocks a subscription grant.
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

/** Raises a running period's grant to `amount` (seats grew); never lowers it. Returns whether it raised. */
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

/** A subscription takes over a running lazy plan grant (amount and period); consumption is kept. */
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
 * Lazily grants a non-renewing plan's recurring credits (free, lifetime) unless its period still runs.
 * Parallel calls grant once; `orgGrantCap` runs Serializable so a creator's orgs never exceed the cap.
 * Docs: payments/credits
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
	/** Per-seat grants: a larger amount inside a running period only raises the grant. */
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

	if ((await isCurrent(db)).current) return "current";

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
				// Serializable only for the per-creator cap (reads other orgs' rows).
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
	/** Ledger reason (default "topup_purchase"). */
	reason?: string;
	/** Manual grants: history label and customer note. */
	category?: string | null;
	customerNote?: string | null;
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
		// Duplicate top-up (webhook redelivery) is a no-op.
		if (isPurchaseIdViolation(err)) return null;
		throw err;
	}
};

/** Takes back the unused rest of a manual grant; `null` when not a manual grant or already revoked/expired. */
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
		// One conditional write waits for an in-flight debit, so the row read after holds what was left.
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

/** An owner's manual credit grants, newest first. */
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

export const getCreditPackageById = (id: string) =>
	db.creditPackage.findUnique({ where: { id } });

/** Resets an owner's recurring balances; reads inside the tx to avoid a stale snapshot (TOCTOU). */
export const resetRecurringBalancesTx = (params: {
	userId?: string | null;
	organizationId?: string | null;
	newPeriodEnd: Date;
	newGranted?: Record<string, number>;
	/** Only these meters (default: all). */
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
			// A lazy plan grant is replaced whatever its period end.
			const planOwned =
				(await getRecurringGrantOrigin(tx, {
					userId,
					organizationId,
					meterKey: balance.meterKey,
				})) === "plan";
			// Compare-and-swap: a redelivered renewal is a no-op; a stale reset never regresses the row.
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
			// `balance` is the pre-update snapshot.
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

const REVOKE_ATTEMPTS = 3;

/**
 * Revokes the unused rest of an owner's recurring balances (refund, dispute, unpaid trial end).
 * Throws when it cannot settle so the webhook delivery is retried. Returns the revoked count.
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

/** Expires the top-up package of a refunded or disputed purchase; `false` when none or already expired. */
export const revokeCreditPackageForPurchaseTx = (
	purchaseId: string,
	reason: string,
): Promise<boolean> =>
	db.$transaction(async (tx) => {
		const found = await tx.creditPackage.findFirst({ where: { purchaseId } });
		if (!found) return false;
		const now = new Date();
		// One conditional write waits for an in-flight debit, so the row read next holds what was left.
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

/** Category and customer note of the given packages. */
export const getCreditPackageLabels = (ids: readonly string[]) =>
	ids.length === 0
		? Promise.resolve([])
		: db.creditPackage.findMany({
				where: { id: { in: [...ids] } },
				select: { id: true, category: true, customerNote: true },
			});
