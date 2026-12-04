import {
	getActiveCreditPackages,
	getCreditBalancesForOrganization,
	getCreditBalancesForUser,
} from "@fuutu/db";
import { z } from "zod";
import { CREDIT_METERS } from "./meters";
import { ownerXorCheck } from "./owner";

export interface CreditBalanceSummary {
	meterKey: string;
	label: string;
	unit: string;
	recurring: {
		granted: number;
		consumed: number;
		remaining: number;
		periodEnd: Date | null;
	};
	topups: {
		total: number;
		consumed: number;
		remaining: number;
		packageCount: number;
	};
	total: number;
}

/**
 * What is left of a recurring balance right now — 0 once its period has
 * ended plus `graceMs` (the next renewal or plan grant starts a new one;
 * nothing carries over). Same rule as the consume transaction.
 */
export function recurringRemainingOf(
	balance: {
		recurringGranted: number;
		recurringConsumed: number;
		recurringPeriodEnd: Date | null;
	} | null,
	now: Date = new Date(),
	graceMs = 0,
): number {
	if (!balance) return 0;
	if (
		balance.recurringPeriodEnd &&
		balance.recurringPeriodEnd.getTime() + graceMs <= now.getTime()
	) {
		return 0;
	}
	return Math.max(0, balance.recurringGranted - balance.recurringConsumed);
}

export const GetCreditBalanceSummarySchema = ownerXorCheck(
	z.object({
		userId: z.string().optional(),
		organizationId: z.string().optional(),
		recurringGraceMs: z.number().int().nonnegative().optional(),
	}),
);

export async function getCreditBalanceSummary(params: {
	userId?: string;
	organizationId?: string;
	/** Same grace as consume — see `recurringRemainingOf`. */
	recurringGraceMs?: number;
}): Promise<CreditBalanceSummary[]> {
	const { userId, organizationId, recurringGraceMs } =
		GetCreditBalanceSummarySchema.parse(params);
	const balances = userId
		? await getCreditBalancesForUser(userId)
		: organizationId
			? await getCreditBalancesForOrganization(organizationId)
			: [];

	const summaries: CreditBalanceSummary[] = [];

	for (const meter of CREDIT_METERS) {
		const balance = balances.find((b) => b.meterKey === meter.key);
		const packages = await getActiveCreditPackages({
			userId,
			organizationId,
			meterKey: meter.key,
		});
		const topupTotal = packages.reduce((s, p) => s + p.amount, 0);
		const topupConsumed = packages.reduce((s, p) => s + p.consumed, 0);
		const topupRemaining = packages.reduce(
			(s, p) => s + (p.amount - p.consumed),
			0,
		);

		const recurringGranted = balance?.recurringGranted ?? 0;
		const recurringConsumed = balance?.recurringConsumed ?? 0;
		const recurringRemaining = recurringRemainingOf(
			balance ?? null,
			new Date(),
			recurringGraceMs,
		);

		summaries.push({
			meterKey: meter.key,
			label: meter.label,
			unit: meter.unit,
			recurring: {
				granted: recurringGranted,
				consumed: recurringConsumed,
				remaining: recurringRemaining,
				periodEnd: balance?.recurringPeriodEnd ?? null,
			},
			topups: {
				total: topupTotal,
				consumed: topupConsumed,
				remaining: topupRemaining,
				packageCount: packages.length,
			},
			total: recurringRemaining + topupRemaining,
		});
	}

	return summaries;
}
