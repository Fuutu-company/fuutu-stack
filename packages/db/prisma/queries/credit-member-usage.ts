import { db } from "../client";
import type { CreditMemberUsage, Prisma } from "../generated/client";

/**
 * How an organization meter is shared between its members — resolved by
 * the caller from the meter's `organization` config (`@fuutu/credits`).
 * - "pool": every member spends the org's credits; only a cap limits one.
 * - "perMember": each member has `included` credits of the recurring
 *   pool; beyond it a member is blocked ("block") or spends the shared
 *   top-ups and overage ("shared").
 */
export type MemberAllocation = {
	/** The acting member. */
	userId: string;
	allocation: "pool" | "perMember";
	beyondIncluded: "block" | "shared";
	/** The member's share per period under "perMember" (0 under "pool"). */
	included: number;
	/** Whether org admins may cap members on this meter. */
	caps: boolean;
};

/** The member's counters for the current period (null: none yet). */
export type MemberUsageSnapshot = {
	included: number;
	consumed: number;
	cap: number | null;
} | null;

export type MemberLimits = {
	/** What the member has consumed this period. */
	consumed: number;
	/** The member's included share this period (raised by "give more"). */
	included: number;
	/** Recurring-pool credits the member may still spend. */
	recurringLimit: number;
	/** Hard limit on this consume (cap, or "block" beyond the share). */
	hardLimit: number;
};

/**
 * Pure: the limits one member's consume runs under. A snapshot of an
 * older period counts as a fresh one (consumed 0, the default share);
 * the cap carries over. Infinity means "no limit".
 */
export function memberLimits(
	allocation: MemberAllocation,
	snapshot: MemberUsageSnapshot,
): MemberLimits {
	const consumed = snapshot?.consumed ?? 0;
	const included = Math.max(snapshot?.included ?? 0, allocation.included);
	const cap = allocation.caps ? (snapshot?.cap ?? null) : null;
	const capRemaining =
		cap === null ? Number.POSITIVE_INFINITY : Math.max(0, cap - consumed);
	if (allocation.allocation === "pool") {
		return {
			consumed,
			included: 0,
			recurringLimit: Number.POSITIVE_INFINITY,
			hardLimit: capRemaining,
		};
	}
	const includedRemaining = Math.max(0, included - consumed);
	return {
		consumed,
		included,
		recurringLimit: includedRemaining,
		hardLimit:
			allocation.beyondIncluded === "block"
				? Math.min(capRemaining, includedRemaining)
				: capRemaining,
	};
}

type DbClient = Prisma.TransactionClient | typeof db;

const memberKey = (
	organizationId: string,
	userId: string,
	meterKey: string,
) => ({
	organizationId_userId_meterKey: { organizationId, userId, meterKey },
});

/** The member's row, as a snapshot of the period ending at `periodEnd`. */
export async function readMemberUsage(
	client: DbClient,
	params: {
		organizationId: string;
		userId: string;
		meterKey: string;
		periodEnd: Date;
	},
): Promise<{ row: CreditMemberUsage | null; snapshot: MemberUsageSnapshot }> {
	const row = await client.creditMemberUsage.findUnique({
		where: memberKey(params.organizationId, params.userId, params.meterKey),
	});
	if (!row) return { row, snapshot: null };
	const samePeriod = row.periodEnd.getTime() === params.periodEnd.getTime();
	return {
		row,
		snapshot: samePeriod
			? { included: row.included, consumed: row.consumed, cap: row.cap }
			: { included: 0, consumed: 0, cap: row.cap },
	};
}

/**
 * Add `amount` to the member's counter inside the consume transaction.
 * The increment is conditional on the member's hard limit (like the
 * balance debit), so concurrent consumes of one member cannot pass a cap
 * together; a losing race throws and the transaction rolls back. A row of
 * an older period is rolled into the current one.
 */
export async function recordMemberConsumeTx(
	tx: Prisma.TransactionClient,
	params: {
		organizationId: string;
		userId: string;
		meterKey: string;
		periodEnd: Date;
		amount: number;
		limits: MemberLimits;
		row: CreditMemberUsage | null;
	},
): Promise<void> {
	const { organizationId, userId, meterKey, periodEnd, amount, limits, row } =
		params;
	if (!row) {
		// Unique (org, user, meter): a racing first insert raises P2002 and
		// the consume transaction is retried.
		await tx.creditMemberUsage.create({
			data: {
				organizationId,
				userId,
				meterKey,
				periodEnd,
				included: limits.included,
				consumed: amount,
			},
		});
		return;
	}
	const samePeriod = row.periodEnd.getTime() === periodEnd.getTime();
	const limitTotal = limits.consumed + limits.hardLimit;
	const result = samePeriod
		? await tx.creditMemberUsage.updateMany({
				where: {
					id: row.id,
					periodEnd,
					...(Number.isFinite(limitTotal) && {
						consumed: { lte: limitTotal - amount },
					}),
				},
				data: { consumed: { increment: amount } },
			})
		: await tx.creditMemberUsage.updateMany({
				where: { id: row.id, periodEnd: row.periodEnd },
				data: { periodEnd, included: limits.included, consumed: amount },
			});
	if (result.count === 0) {
		throw new Error("Insufficient member credits (concurrent consume)");
	}
}

/** The limits a member's consume runs under now (outside a transaction — checks). */
export const getMemberLimits = async (params: {
	organizationId: string;
	meterKey: string;
	/** The org balance's current period end. */
	periodEnd: Date;
	allocation: MemberAllocation;
}): Promise<MemberLimits> => {
	const { snapshot } = await readMemberUsage(db, {
		organizationId: params.organizationId,
		userId: params.allocation.userId,
		meterKey: params.meterKey,
		periodEnd: params.periodEnd,
	});
	return memberLimits(params.allocation, snapshot);
};

/** Member usage rows of an org meter (any period — the caller filters). */
export const listCreditMemberUsage = (params: {
	organizationId: string;
	meterKey: string;
}) =>
	db.creditMemberUsage.findMany({
		where: {
			organizationId: params.organizationId,
			meterKey: params.meterKey,
		},
	});

/** One member's usage row of an org meter. */
export const getCreditMemberUsage = (params: {
	organizationId: string;
	userId: string;
	meterKey: string;
}) =>
	db.creditMemberUsage.findUnique({
		where: memberKey(params.organizationId, params.userId, params.meterKey),
	});

/**
 * Org-admin changes to one member's allowance on a meter: `cap` (null
 * removes it) persists across periods; `included` raises the member's
 * share for the current period only ("give more" — never lowers it).
 */
export const updateCreditMemberAllowance = async (params: {
	organizationId: string;
	userId: string;
	meterKey: string;
	/** The org balance's current period end. */
	periodEnd: Date;
	/** The member's default share this period. */
	defaultIncluded: number;
	cap?: number | null;
	included?: number;
}): Promise<CreditMemberUsage> => {
	const { organizationId, userId, meterKey, periodEnd } = params;
	return db.$transaction(async (tx) => {
		const { row, snapshot } = await readMemberUsage(tx, {
			organizationId,
			userId,
			meterKey,
			periodEnd,
		});
		const currentIncluded = Math.max(
			snapshot?.included ?? 0,
			params.defaultIncluded,
		);
		const data = {
			periodEnd,
			consumed: snapshot?.consumed ?? 0,
			included:
				params.included === undefined
					? currentIncluded
					: Math.max(currentIncluded, params.included),
			cap: params.cap === undefined ? (snapshot?.cap ?? null) : params.cap,
		};
		if (!row) {
			return tx.creditMemberUsage.create({
				data: { organizationId, userId, meterKey, ...data },
			});
		}
		return tx.creditMemberUsage.update({ where: { id: row.id }, data });
	});
};
