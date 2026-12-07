// Every plan an owner holds now, read from Purchase rows; feeds `./merge`. Server-only.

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

export type EntitlementSource = {
	kind: PlanSourceKind;
	planId: PlanId;
	tier: PlanTier;
	/** Purchase behind a provider, lifetime or manual source. */
	purchaseId?: string;
	subscriptionId?: string | null;
	provider?: string;
	status?: string;
	/** null: none / unlimited. */
	periodEnd?: Date | null;
	/** Billed seats. */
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

/** A manual plan while `manualBilling` is off grants nothing until it is on again; rows stay untouched. */
export function isInactiveManualPurchase(purchase: {
	provider?: string | null;
}): boolean {
	return (
		purchase.provider === MANUAL_PROVIDER_ID &&
		!paymentsConfig.manualBilling.enabled
	);
}

export function subscriptionSourceKind(purchase: {
	provider: string;
}): PlanSourceKind {
	return purchase.provider === MANUAL_PROVIDER_ID ? "manual" : "provider";
}

/** Null for add-ons and unmapped products. */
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

/** The free baseline every owner holds. */
export function freeSource(): EntitlementSource {
	const planId = getFreePlanId() ?? ("free" as PlanId);
	return { kind: "free", planId, tier: planIdToTier(planId) };
}

/** Newest first; a free owner costs one query. */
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

/** Subscriptions (provider and manual), a lifetime plan and the free baseline. */
export async function resolvePlanSources(
	owner: PurchaseOwner,
): Promise<EntitlementSource[]> {
	const subscriptions = (await loadPlanSubscriptions(owner))
		.map(toSubscriptionSource)
		.filter((s): s is EntitlementSource => s !== null);
	const lifetime = await loadLifetimeSource(owner);
	return [...subscriptions, ...(lifetime ? [lifetime] : []), freeSource()];
}
