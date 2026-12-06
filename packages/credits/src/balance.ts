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
	/** Every active package — purchased top-ups and support credits. */
	topups: PackageSummary;
	/**
	 * The part of `topups` support granted by hand (packages with a
	 * manual-grant category) — "Credits from support", not a purchase.
	 */
	manual: PackageSummary;
	total: number;
}

export interface PackageSummary {
	total: number;
	consumed: number;
	remaining: number;
	packageCount: number;
}

function summarizePackages(
	packages: readonly { amount: number; consumed: number }[],
): PackageSummary {
	const total = packages.reduce((s, p) => s + p.amount, 0);
	const consumed = packages.reduce((s, p) => s + p.consumed, 0);
	return {
		total,
		consumed,
		remaining: packages.reduce((s, p) => s + (p.amount - p.consumed), 0),
		packageCount: packages.length,
	};
}

/**
 * What is left of a recurring balance right now — 0 once its period has
 * ended (the next renewal or plan grant starts a new one; nothing carries
 * over, no grace). Same rule as the consume transaction.
 */
export function recurringRemainingOf(
	balance: {
		recurringGranted: number;
		recurringConsumed: number;
		recurringPeriodEnd: Date | null;
	} | null,
	now: Date = new Date(),
): number {
	if (!balance) return 0;
	if (
		balance.recurringPeriodEnd &&
		balance.recurringPeriodEnd.getTime() <= now.getTime()
	) {
		return 0;
	}
	return Math.max(0, balance.recurringGranted - balance.recurringConsumed);
}

export const GetCreditBalanceSummarySchema = ownerXorCheck(
	z.object({
		userId: z.string().optional(),
		organizationId: z.string().optional(),
	}),
);

export async function getCreditBalanceSummary(params: {
	userId?: string;
	organizationId?: string;
}): Promise<CreditBalanceSummary[]> {
	const { userId, organizationId } =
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
		const topups = summarizePackages(packages);
		const manual = summarizePackages(packages.filter((p) => p.category));

		const recurringGranted = balance?.recurringGranted ?? 0;
		const recurringConsumed = balance?.recurringConsumed ?? 0;
		const recurringRemaining = recurringRemainingOf(balance ?? null);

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
			topups,
			manual,
			total: recurringRemaining + topups.remaining,
		});
	}

	return summaries;
}
