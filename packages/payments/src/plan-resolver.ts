// Plan resolution and limit helpers. Server-only.

import { PLANS, type PlanId, type PlanTier, TIER_ORDER } from "./config";
import { getPlanIdForProductId } from "./config.server";
import {
	getLimit,
	type LimitKey,
	type LimitValue,
	planIdToTier,
} from "./features";
import { getActivePlanId } from "./sync";

export type ResolvedPlan = {
	planId: PlanId;
	tier: PlanTier;
};

/** Single-plan view (newest gating subscription, lifetime, else free). Gates use the merged entitlement instead. */
export async function resolveActivePlan(
	userId?: string | null,
	organizationId?: string | null,
): Promise<ResolvedPlan> {
	const productId = await getActivePlanId(userId, organizationId);
	if (!productId) return { planId: "free", tier: planIdToTier("free") };
	const planId = getPlanIdForProductId(productId);
	if (!planId || !(planId in PLANS)) {
		return { planId: "free", tier: planIdToTier("free") };
	}
	return { planId, tier: planIdToTier(planId) };
}

export function meetsTier(current: PlanTier, required: PlanTier): boolean {
	return TIER_ORDER.indexOf(current) >= TIER_ORDER.indexOf(required);
}

export function getPlanLimit(planId: PlanId, key: LimitKey): LimitValue {
	return getLimit(planId, key);
}

export type LimitCheckResult =
	| { ok: true }
	| { ok: false; reason: "feature-not-available" }
	| { ok: false; reason: "limit-exceeded"; limit: number; current: number };

export function checkLimit(
	limit: LimitValue,
	currentCount: number,
): LimitCheckResult {
	if (limit === false) return { ok: false, reason: "feature-not-available" };
	if (limit === "unlimited") return { ok: true };
	if (currentCount >= limit) {
		return {
			ok: false,
			reason: "limit-exceeded",
			limit,
			current: currentCount,
		};
	}
	return { ok: true };
}
