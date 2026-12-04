import { z } from "zod";
import { db } from "../client";
import type { CreditBalance, CreditEvent, Prisma } from "../generated/client";
import { assertSingleOwner } from "./owner";
import { isUniqueViolation } from "./transaction";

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

// ─── Transactional operations ───────────────────────────────────────────────
// These wrap multi-step credit operations in db.$transaction() so callers
// never need direct access to the db client.

export type ConsumeCreditsTxResult = {
	ok: boolean;
	consumed: number;
	remaining: number;
	source: "recurring" | "topup" | "overage" | "unlimited";
	error?: "credits_exceeded";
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
	 * The owner's plan grants this meter "unlimited": record the usage as
	 * one `source: "unlimited"` event and never touch or check a balance.
	 */
	unlimited?: boolean;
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
	} = params;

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
							{
								OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
							},
						],
					},
					orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
				});
				const activePackages = packages.filter(
					(p) => p.amount - p.consumed > 0,
				);

				// A recurring balance is spendable only inside its period — an
				// ended period waits for its renewal (subscription webhook or
				// ensurePlanCredits), it never carries over.
				const now = new Date();
				const recurringRemaining =
					balance.recurringPeriodEnd > now
						? Math.max(0, balance.recurringGranted - balance.recurringConsumed)
						: 0;
				const topupRemaining = activePackages.reduce(
					(sum, p) => sum + (p.amount - p.consumed),
					0,
				);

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
							data: { ...data, idempotencyKey: keyForThisEvent },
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
				if (!allowOverage && amount > recurringRemaining + topupRemaining) {
					return {
						ok: false,
						consumed: 0,
						remaining: recurringRemaining + topupRemaining,
						source: "recurring" as const,
						error: "credits_exceeded" as const,
					};
				}

				let remainingToConsume = amount;
				let recurringDebit = 0;
				let topupDebit = 0;
				let overageDebit = 0;

				// 1. Consume from recurring first
				if (recurringRemaining > 0 && remainingToConsume > 0) {
					const fromRecurring = Math.min(
						recurringRemaining,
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
					const result = await tx.creditPackage.updateMany({
						where: {
							id: pkg.id,
							consumed: { lte: pkg.amount - fromPkg },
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
				const remaining =
					Math.max(0, recurringRemaining - recurringDebit - overageDebit) +
					(topupRemaining - topupDebit);
				const source =
					amount <= recurringRemaining
						? ("recurring" as const)
						: amount <= recurringRemaining + topupRemaining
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
}): Promise<void> => {
	assertSingleOwner(params);
	const { userId, organizationId, meterKey, amount, periodEnd } = params;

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
				// not a read-then-write race.
				const result = await tx.creditBalance.updateMany({
					where: {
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
					reason: "subscription_grant",
				},
			});
		}),
	);
};

/** `CreditEvent.reason` of a recurring grant written by ensurePlanRecurringCreditsTx. */
export const PLAN_GRANT_REASON = "plan_grant";

/**
 * Lazily grant the recurring credits of a plan that no subscription
 * renews (the free plan, a lifetime plan): the balance gets `amount` for
 * a fresh period ending at `periodEnd` unless the current period is
 * already such a grant — the row exists, its period has not ended, it
 * carries `amount`, and the newest recurring lifecycle event (grant,
 * reset, revoke) is a `plan_grant`. Anything else — no row, an ended
 * period, a zero row from an earlier first-touch consume, the remains of
 * an ended or revoked subscription — is replaced.
 *
 * Concurrency-safe: a missing row is inserted under the per-owner unique
 * index (the loser of a race gets P2002 and grants nothing), an existing
 * row is replaced with a compare-and-swap on its observed period and
 * grant (the loser's update matches no row). Exactly one grant event per
 * period. Returns whether this call granted.
 */
export const ensurePlanRecurringCreditsTx = async (params: {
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
	const owner = ownerWhere(userId, organizationId);

	const balance = await db.creditBalance.findFirst({
		where: { ...owner, meterKey },
	});
	if (
		balance &&
		balance.recurringPeriodEnd > now &&
		balance.recurringGranted === amount
	) {
		const lastLifecycleEvent = await db.creditEvent.findFirst({
			where: {
				...owner,
				meterKey,
				packageId: null,
				source: { in: ["admin_grant", "reset"] },
				reason: { not: "topup_purchase" },
			},
			orderBy: [{ createdAt: "desc" }, { id: "desc" }],
			select: { reason: true },
		});
		if (lastLifecycleEvent?.reason === PLAN_GRANT_REASON) return false;
	}

	try {
		return await db.$transaction(async (tx) => {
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
				if (result.count === 0) return false;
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
					reason: PLAN_GRANT_REASON,
				},
			});
			return true;
		});
	} catch (err) {
		// A concurrent call inserted the row first and granted this period.
		if (!balance && isUniqueViolation(err)) return false;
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
}): Promise<void> => {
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

	try {
		await db.$transaction(async (tx) => {
			await tx.creditPackage.create({
				data: {
					userId: userId ?? null,
					organizationId: organizationId ?? null,
					meterKey,
					amount,
					expiresAt: expiresAt ?? null,
					purchaseId: purchaseId ?? null,
					priority: priority ?? 10,
				},
			});

			await tx.creditEvent.create({
				data: {
					userId: userId ?? null,
					organizationId: organizationId ?? null,
					meterKey,
					amount,
					source: "admin_grant",
					reason: "topup_purchase",
				},
			});
		});
	} catch (err) {
		// A partial unique index on credit_package(purchaseId) makes a
		// duplicate top-up grant (e.g. webhook redelivery) a no-op. Any
		// other unique violation is a real conflict — re-throw it.
		if (isPurchaseIdViolation(err)) return;
		throw err;
	}
};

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
}): Promise<CreditBalance[]> => {
	const { userId, organizationId, newPeriodEnd, newGranted } = params;

	return db.$transaction(async (tx) => {
		const balances = await tx.creditBalance.findMany({
			where: ownerWhere(userId, organizationId),
		});
		const reset: CreditBalance[] = [];
		for (const balance of balances) {
			const newAmount = newGranted?.[balance.meterKey];
			// Compare-and-swap: skip only rows that already reflect this exact
			// reset — a redelivered renewal is a no-op, but a reset carrying a
			// different grant (plan change) or a newer period still applies.
			// A stale reset (older periodEnd) never regresses the row.
			const result = await tx.creditBalance.updateMany({
				where: {
					id: balance.id,
					...(newAmount === undefined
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
		const pkg = await tx.creditPackage.findFirst({ where: { purchaseId } });
		const now = new Date();
		if (!pkg || (pkg.expiresAt !== null && pkg.expiresAt <= now)) {
			return false;
		}
		await tx.creditPackage.update({
			where: { id: pkg.id },
			data: { expiresAt: now },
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
