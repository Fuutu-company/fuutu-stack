import type { BillingInterval, PlanId } from "@fuutu/payments/config";

/** Provider-side price IDs per plan, keyed by billing interval. */
export type PlanPriceIds = { monthly?: string; yearly?: string };

/** The provider subscription the customer manages (`subscription.active`). */
export type ProviderSubscription = {
	/** Resolved on the server — covers no-trial products too. */
	planId: PlanId | null;
	interval: BillingInterval | null;
	productId: string | null;
};

/**
 * The plan a billing page shows as current. The entitlement's plan
 * (`payments.subscription.plan`: every plan the owner holds — provider,
 * assigned by support, lifetime, free) decides; the provider subscription
 * only adds its billing interval when it is that plan. Before the
 * entitlement loads, the subscription's plan stands in (a yearly
 * subscription carries the yearly price ID — both are checked).
 */
export function currentPlanOf({
	entitlementPlanId,
	subscription,
	priceIds,
	freePlanId,
}: {
	entitlementPlanId: PlanId | null | undefined;
	subscription: ProviderSubscription | null;
	priceIds: Partial<Record<PlanId, PlanPriceIds>>;
	freePlanId: PlanId | undefined;
}): { planId: PlanId | undefined; interval: BillingInterval } {
	const subscribed = subscriptionPlanOf(subscription, priceIds);
	if (entitlementPlanId) {
		return {
			planId: entitlementPlanId,
			interval:
				subscribed?.planId === entitlementPlanId
					? subscribed.interval
					: "month",
		};
	}
	return subscribed ?? { planId: freePlanId, interval: "month" };
}

function subscriptionPlanOf(
	subscription: ProviderSubscription | null,
	priceIds: Partial<Record<PlanId, PlanPriceIds>>,
): { planId: PlanId; interval: BillingInterval } | null {
	if (!subscription) return null;
	if (subscription.planId) {
		return {
			planId: subscription.planId,
			interval: subscription.interval ?? "month",
		};
	}
	if (!subscription.productId) return null;
	for (const [id, ids] of Object.entries(priceIds) as [
		PlanId,
		PlanPriceIds | undefined,
	][]) {
		if (ids?.yearly === subscription.productId) {
			return { planId: id, interval: "year" };
		}
		if (ids?.monthly === subscription.productId) {
			return { planId: id, interval: "month" };
		}
	}
	return null;
}
