/**
 * Plan sources — every plan an owner holds right now, read from the
 * Purchase rows (the source of truth). Feeds the entitlement merge
 * (`./merge`): limits, features and credits resolve to the most generous
 * value across these sources. Server-only (DB, env).
 */

import {
	getActiveOneTimePlanPurchase,
	getActiveSubscriptionForOrganization,
	getActiveSubscriptionForUser,
	getActiveSubscriptionsForOwner,
	type PurchaseOwner,
} from "@fuutu/db";
import { isAddonPlan, planIdOfPurchase } from "./billing-policy";
import {
	MANUAL_PROVIDER_ID,
	type PlanId,
	type PlanTier,
	paymentsConfig,
} from "./config";
import { getOneTimePlanPriceIds } from "./config.server";
import { planIdToTier } from "./features";
import type { PlanSourceKind } from "./merge";
import { getFreePlanId } from "./plans";

/** One plan an owner holds. */
export type EntitlementSource = {
	kind: PlanSourceKind;
	planId: PlanId;
	tier: PlanTier;
	/** Purchase row behind a provider, lifetime or manual source. */
	purchaseId?: string;
	/** Provider subscription id of a subscription source. */
	subscriptionId?: string | null;
	/** Payment provider of the purchase ("creem", "stripe", …). */
	provider?: string;
	status?: string;
	/** Current period end of a subscription (null: none / unlimited). */
	periodEnd?: Date | null;
	/** Billed quantity (seats) of the purchase. */
	quantity?: number;
};

type SourcePurchase = {
	id: string;
	subscriptionId?: string | null;
	provider: string;
	status: string;
	productId: string | null;
	priceId: string;
	currentPeriodEnd: Date | null;
	quantity: number;
};

/**
 * A plan support assigned by hand while the `manualBilling` module is
 * off: it grants nothing (no limits, features or credits) until the
 * module is switched on again. The rows stay untouched.
 */
export function isInactiveManualPurchase(purchase: {
	provider?: string | null;
}): boolean {
	return (
		purchase.provider === MANUAL_PROVIDER_ID &&
		!paymentsConfig.manualBilling.enabled
	);
}

/** Source kind of a stored subscription. */
export function subscriptionSourceKind(purchase: {
	provider: string;
}): PlanSourceKind {
	return purchase.provider === MANUAL_PROVIDER_ID ? "manual" : "provider";
}

/** A subscription purchase as a plan source; null for add-ons and unmapped products. */
export function toSubscriptionSource(
	purchase: SourcePurchase,
): EntitlementSource | null {
	if (isInactiveManualPurchase(purchase)) return null;
	const planId = planIdOfPurchase(purchase);
	if (!planId || isAddonPlan(planId)) return null;
	return {
		kind: subscriptionSourceKind(purchase),
		planId,
		tier: planIdToTier(planId),
		purchaseId: purchase.id,
		subscriptionId: purchase.subscriptionId ?? null,
		provider: purchase.provider,
		status: purchase.status,
		periodEnd: purchase.currentPeriodEnd,
		quantity: purchase.quantity,
	};
}

/** The free baseline every owner holds (a paid plan is never worse). */
export function freeSource(): EntitlementSource {
	const planId = getFreePlanId() ?? ("free" as PlanId);
	return { kind: "free", planId, tier: planIdToTier(planId) };
}

/**
 * Every access-gating plan subscription of the owner, newest first. The
 * newest one comes from a single query; only an owner that has one is
 * asked for the rest — a free owner costs one query.
 */
export async function loadPlanSubscriptions(
	owner: PurchaseOwner,
): Promise<SourcePurchase[]> {
	const newest =
		"organizationId" in owner
			? await getActiveSubscriptionForOrganization(owner.organizationId)
			: await getActiveSubscriptionForUser(owner.userId);
	if (!newest) return [];
	const all = await getActiveSubscriptionsForOwner(owner);
	return [newest, ...all.filter((sub) => sub.id !== newest.id)];
}

/** The owner's lifetime plan source, if one-time plans are configured. */
export async function loadLifetimeSource(
	owner: PurchaseOwner,
): Promise<EntitlementSource | null> {
	const priceIds = getOneTimePlanPriceIds();
	if (priceIds.length === 0) return null;
	const purchase = await getActiveOneTimePlanPurchase(owner, priceIds);
	if (!purchase) return null;
	const planId = planIdOfPurchase(purchase);
	if (!planId) return null;
	return {
		kind: "lifetime",
		planId,
		tier: planIdToTier(planId),
		purchaseId: purchase.id,
		provider: purchase.provider,
		status: purchase.status,
		periodEnd: null,
		quantity: purchase.quantity,
	};
}

/**
 * Every plan the owner holds right now: access-gating subscriptions
 * (provider and manual), a lifetime plan, and the free baseline.
 */
export async function resolvePlanSources(
	owner: PurchaseOwner,
): Promise<EntitlementSource[]> {
	const subscriptions = (await loadPlanSubscriptions(owner))
		.map(toSubscriptionSource)
		.filter((s): s is EntitlementSource => s !== null);
	const lifetime = await loadLifetimeSource(owner);
	return [...subscriptions, ...(lifetime ? [lifetime] : []), freeSource()];
}
