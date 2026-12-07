/**
 * Pure, client-safe entitlement merge: per key the most generous value across
 * held plans (false < numbers < "unlimited"), features unioned, recurring credits
 * the maximum per meter granted once — never the sum.
 */

import {
	CREDITS,
	type CreditGrant,
	LIMITS,
	type LimitValue,
	PLANS,
	type Plan,
	type PlanId,
	type PlanLimits,
	type PlanTier,
	TIER_ORDER,
} from "./config";
import { getFeaturesForTier, planIdToTier } from "./features";

function rank(value: LimitValue): number {
	if (value === "unlimited") return Number.POSITIVE_INFINITY;
	if (value === false) return Number.NEGATIVE_INFINITY;
	return value;
}

/** `false` for none. */
export function mostGenerous(values: readonly LimitValue[]): LimitValue {
	let best: LimitValue = false;
	for (const value of values) {
		if (rank(value) > rank(best)) best = value;
	}
	return best;
}

/** Per-key most generous limits; app-added keys merge the same way. */
export function mergeLimits(planIds: readonly PlanId[]): PlanLimits {
	const keys = new Set<string>();
	for (const planId of planIds) {
		for (const key of Object.keys(LIMITS[planId] ?? {})) keys.add(key);
	}
	const merged: Record<string, LimitValue> = {};
	for (const key of keys) {
		merged[key] = mostGenerous(
			planIds.map(
				(planId) =>
					(LIMITS[planId] as Record<string, LimitValue> | undefined)?.[key] ??
					false,
			),
		);
	}
	return merged as unknown as PlanLimits;
}

/** Stable catalog order. */
export function mergeFeatureIds(planIds: readonly PlanId[]): string[] {
	const ids = new Set<string>();
	for (const planId of planIds) {
		for (const feature of getFeaturesForTier(planIdToTier(planId))) {
			ids.add(feature.id);
		}
	}
	return [...ids];
}

/** "free" for none. */
export function highestTier(planIds: readonly PlanId[]): PlanTier {
	let best = 0;
	for (const planId of planIds) {
		best = Math.max(best, TIER_ORDER.indexOf(planIdToTier(planId)));
	}
	return TIER_ORDER[best] ?? "free";
}

export type CreditSourceInput = {
	planId: PlanId;
	/** A provider subscription whose webhooks grant its credits; others are granted lazily. */
	managed: boolean;
	/** Default 1. */
	seats?: number;
};

export type { CreditGrant };

export function creditGrantValue(
	grant: CreditGrant | undefined,
	seats = 1,
): LimitValue {
	if (grant === undefined) return false;
	if (typeof grant === "object") {
		return Math.max(0, grant.perSeat) * Math.max(1, Math.floor(seats));
	}
	return grant;
}

export type MergedCredit = {
	amount: number | "unlimited";
	/** Index of the leading source. */
	leader: number;
};

/**
 * Most generous allowance per meter and its leader. Ties go to a managed source,
 * so a provider subscription keeps driving its own period, then the earlier one.
 */
export function mergeCredits(
	sources: readonly CreditSourceInput[],
	meterKeys?: readonly string[],
): Record<string, MergedCredit> {
	const keys = new Set<string>(meterKeys ?? []);
	if (!meterKeys) {
		for (const source of sources) {
			for (const key of Object.keys(CREDITS[source.planId] ?? {})) {
				keys.add(key);
			}
		}
	}
	const merged: Record<string, MergedCredit> = {};
	for (const key of keys) {
		let leader = -1;
		let best: LimitValue = false;
		sources.forEach((source, index) => {
			const value = creditGrantValue(
				(CREDITS[source.planId] as Record<string, CreditGrant> | undefined)?.[
					key
				],
				source.seats,
			);
			if (value === false || value === 0) return;
			const better = rank(value) > rank(best);
			const tieToManaged =
				rank(value) === rank(best) &&
				leader >= 0 &&
				source.managed &&
				!sources[leader]?.managed;
			if (better || tieToManaged) {
				best = value;
				leader = index;
			}
		});
		if (leader >= 0 && best !== false) {
			merged[key] = { amount: best, leader };
		}
	}
	return merged;
}

/** Display preference on a tier tie. */
export const SOURCE_KIND_ORDER = [
	"provider",
	"lifetime",
	"manual",
	"free",
] as const;

export type PlanSourceKind = (typeof SOURCE_KIND_ORDER)[number];

/** The display plan: highest tier, then `SOURCE_KIND_ORDER`, then the earlier source. -1 for none. */
export function pickDisplaySource(
	sources: readonly { planId: PlanId; kind: PlanSourceKind }[],
): number {
	let best = -1;
	sources.forEach((source, index) => {
		if (best < 0) {
			best = index;
			return;
		}
		const current = sources[best];
		if (!current) return;
		const tier = TIER_ORDER.indexOf(planIdToTier(source.planId));
		const bestTier = TIER_ORDER.indexOf(planIdToTier(current.planId));
		if (
			tier > bestTier ||
			(tier === bestTier &&
				SOURCE_KIND_ORDER.indexOf(source.kind) <
					SOURCE_KIND_ORDER.indexOf(current.kind))
		) {
			best = index;
		}
	});
	return best;
}

export function isFreePlan(planId: PlanId): boolean {
	return (PLANS[planId] as Plan | undefined)?.billingType === "free";
}
