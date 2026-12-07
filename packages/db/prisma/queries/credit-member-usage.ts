import { db } from "../client";
import type { CreditMemberUsage, Prisma } from "../generated/client";

/**
 * How an org meter is shared: "pool" (only a cap limits a member) or "perMember"
 * (`included` share each, then "block" or "shared" pool, top-ups, overage).
 */
export type MemberAllocation = {
	userId: string;
	allocation: "pool" | "perMember";
	beyondIncluded: "block" | "shared";
	/** Default share per period under "perMember" (0 under "pool"); computed live, so seat changes apply at once. */
	included: number;
	/** Whether org admins may cap members on this meter. */
	caps: boolean;
};

/** The member's counters for the current period. */
export type MemberUsageSnapshot = {
	/** Extra share an org admin gave for this period. */
	extra: number;
	consumed: number;
	cap: number | null;
} | null;

export type MemberLimits = {
	consumed: number;
	/** Live default share plus the extra. */
	included: number;
	/** Recurring-pool credits the member may still spend. */
	recurringLimit: number;
	/** Hard limit on this consume (cap, or "block" beyond the share). */
	hardLimit: number;
};

/** Pure limits of one member's consume. An older period's snapshot counts as fresh; the cap carries over. Infinity = no limit. */
export function memberLimits(
	allocation: MemberAllocation,
	snapshot: MemberUsageSnapshot,
): MemberLimits {
	const consumed = snapshot?.consumed ?? 0;
	const included = allocation.included + (snapshot?.extra ?? 0);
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
		// "shared": past the share, spend the shared pool before overage.
		recurringLimit:
			allocation.beyondIncluded === "shared"
				? Number.POSITIVE_INFINITY
				: includedRemaining,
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

/** The member's row as a snapshot of the period ending at `periodEnd`. */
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
			? { extra: row.extra, consumed: row.consumed, cap: row.cap }
			: { extra: 0, consumed: 0, cap: row.cap },
	};
}

/** Conditional on the member's hard limit, so concurrent consumes cannot pass a cap together. */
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
		// A racing first insert raises P2002 and the consume transaction is retried.
		await tx.creditMemberUsage.create({
			data: {
				organizationId,
				userId,
				meterKey,
				periodEnd,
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
				data: { periodEnd, extra: 0, consumed: amount },
			});
	if (result.count === 0) {
		throw new Error("Insufficient member credits (concurrent consume)");
	}
}

/** A member's current limits, outside a transaction. */
export const getMemberLimits = async (params: {
	organizationId: string;
	meterKey: string;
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

/** Member usage rows of an org meter (any period). */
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

export const getCreditMemberUsage = (params: {
	organizationId: string;
	userId: string;
	meterKey: string;
}) =>
	db.creditMemberUsage.findUnique({
		where: memberKey(params.organizationId, params.userId, params.meterKey),
	});

/**
 * Org-admin allowance changes: `cap` (null removes it) persists across periods; `included` raises the
 * current share only. Never writes `consumed` in the running period; a lost race is retried.
 */
export const updateCreditMemberAllowance = async (params: {
	organizationId: string;
	userId: string;
	meterKey: string;
	periodEnd: Date;
	/** The member's live default share this period. */
	defaultIncluded: number;
	cap?: number | null;
	included?: number;
}): Promise<CreditMemberUsage> => {
	const { organizationId, userId, meterKey, periodEnd } = params;
	for (let attempt = 0; attempt < 3; attempt++) {
		const { row, snapshot } = await readMemberUsage(db, {
			organizationId,
			userId,
			meterKey,
			periodEnd,
		});
		const currentExtra = snapshot?.extra ?? 0;
		const extra =
			params.included === undefined
				? currentExtra
				: Math.max(currentExtra, params.included - params.defaultIncluded);
		const cap = params.cap === undefined ? (snapshot?.cap ?? null) : params.cap;
		if (!row) {
			try {
				return await db.creditMemberUsage.create({
					data: { organizationId, userId, meterKey, periodEnd, extra, cap },
				});
			} catch (err) {
				// A first consume created the row meanwhile; read it again.
				if ((err as { code?: string }).code === "P2002") continue;
				throw err;
			}
		}
		const samePeriod = row.periodEnd.getTime() === periodEnd.getTime();
		const result = await db.creditMemberUsage.updateMany({
			where: { id: row.id, periodEnd: row.periodEnd },
			data: samePeriod
				? { extra, cap }
				: { periodEnd, consumed: 0, extra, cap },
		});
		if (result.count === 1) {
			return db.creditMemberUsage.findUniqueOrThrow({ where: { id: row.id } });
		}
	}
	throw new Error("updateCreditMemberAllowance: member usage kept changing");
};
