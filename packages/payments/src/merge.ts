/**
 * Entitlement merge — pure functions, no I/O.
 *
 * An owner can hold several active plans at once (a purchased plan, a
 * lifetime plan, the free baseline, …). Every limit, feature and credit
 * grant resolves to the MOST GENEROUS value across all of them, per key:
 *
 *   false  <  0 < 1 < …  <  "unlimited"
 *
 * Features are the union of every plan's features; recurring credits are
 * the maximum per meter, granted once from one "leading" plan — never the
 * sum (holding two plans never doubles an allowance).
 *
 * Client-safe: reads the plan catalog only.
 */

import {
	CREDITS,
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

/** Rank of a limit value — higher is more generous. */
function rank(value: LimitValue): number {
	if (value === "unlimited") return Number.POSITIVE_INFINITY;
	if (value === false) return Number.NEGATIVE_INFINITY;
	return value;
}

/** The most generous of `values`; `false` (not available) for none. */
export function mostGenerous(values: readonly LimitValue[]): LimitValue {
	let best: LimitValue = false;
	for (const value of values) {
		if (rank(value) > rank(best)) best = value;
	}
	return best;
}

/**
 * Per-key most generous limits of the given plans. Generic over the keys
 * of `LIMITS` — a limit key an app adds merges the same way. An empty
 * list yields `false` for every key.
 */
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

/** Union of the feature ids of the given plans (stable catalog order). */
export function mergeFeatureIds(planIds: readonly PlanId[]): string[] {
	const ids = new Set<string>();
	for (const planId of planIds) {
		for (const feature of getFeaturesForTier(planIdToTier(planId))) {
			ids.add(feature.id);
		}
	}
	return [...ids];
}

/** Highest tier among the plans; "free" for none. */
export function highestTier(planIds: readonly PlanId[]): PlanTier {
	let best = 0;
	for (const planId of planIds) {
		best = Math.max(best, TIER_ORDER.indexOf(planIdToTier(planId)));
	}
	return TIER_ORDER[best] ?? "free";
}

/** A plan an owner holds, as far as recurring credits are concerned. */
export type CreditSourceInput = {
	planId: PlanId;
	/**
	 * A provider subscription whose webhooks grant and renew its credits.
	 * Other sources (free baseline, lifetime, manual plans) are granted
	 * lazily on a rolling period.
	 */
	managed: boolean;
	/** Seat count for `{ perSeat }` grants (default 1). */
	seats?: number;
};

/** A plan's grant for one meter — a fixed amount, unlimited or per seat. */
export type CreditGrant = LimitValue | { perSeat: number };

/** Numeric/unlimited value of a grant for `seats` seats. */
export function grantValue(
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
	/** Most generous recurring allowance per period. */
	amount: number | "unlimited";
	/** Index into the sources of the plan that supplies it (the leader). */
	leader: number;
};

/**
 * Most generous recurring credit allowance per meter across the sources,
 * plus the source that supplies it. Ties go to a managed (webhook-driven)
 * source, then to the earlier source — so a provider subscription keeps
 * driving its own period when another plan grants the same amount.
 * Meters no source grants (0, missing or `false`) are left out.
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
			const value = grantValue(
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

/** Kinds of plan source, in display preference on a tier tie. */
export const SOURCE_KIND_ORDER = [
	"provider",
	"lifetime",
	"manual",
	"free",
] as const;

export type PlanSourceKind = (typeof SOURCE_KIND_ORDER)[number];

/**
 * Index of the plan shown as "the" plan: the highest tier; on a tie the
 * kind first in `SOURCE_KIND_ORDER` (billing truth first), then the
 * earlier source. -1 for no sources.
 */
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

/** Whether a plan is the catalog's free plan (`billingType: "free"`). */
export function isFreePlan(planId: PlanId): boolean {
	return (PLANS[planId] as Plan | undefined)?.billingType === "free";
}
