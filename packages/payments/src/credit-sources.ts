/**
 * Which held plan grants each meter's recurring credits: per meter the most
 * generous plan leads and grants once — a provider subscription via webhooks,
 * any other plan lazily (`ensurePlanCredits`). Server-only. Docs: payments/credits
 */

import { getMeter, meterOrganizationConfig } from "@fuutu/credits/meters";
import {
	countOrganizationMembers,
	getCreditManagingSubscriptionsForOwner,
	type PurchaseOwner,
} from "@fuutu/db";
import { isAddonPlan, planIdOfPurchase } from "./billing-policy";
import { CREDITS, type CreditGrant, PLANS, type PlanId } from "./config";
import { getOrgEntitlement, getUserEntitlement } from "./entitlements";
import { planIdToTier } from "./features";
import { type MergedCredit, mergeCredits } from "./merge";
import {
	type EntitlementSource,
	isInactiveManualPurchase,
	subscriptionSourceKind,
	toSubscriptionSource,
} from "./plan-sources";

export type CreditPurchase = {
	id: string;
	subscriptionId?: string | null;
	provider?: string;
	status: string;
	productId: string | null;
	priceId: string;
	currentPeriodEnd: Date | null;
	quantity?: number;
};

export type CreditSources = {
	/** The display plan (highest tier of the access-granting plans). */
	planId: PlanId;
	/** Access-granting plus dunning subscriptions. */
	sources: EntitlementSource[];
	/** Access-granting only (gates, overage). */
	access: EntitlementSource[];
	/** Live provider subscriptions (incl. PAST_DUE / PAUSED), add-ons excluded. */
	managing: CreditPurchase[];
	merged: Record<string, MergedCredit>;
	/** Aligned with `sources`. */
	seats: number[];
	/** Live subscriptions of a product no plan maps to: the provider owns the credits. */
	unmapped: CreditPurchase[];
};

export function isAccessGating(
	purchase: { status: string; currentPeriodEnd: Date | null },
	now: Date,
): boolean {
	if (purchase.status === "ACTIVE" || purchase.status === "TRIALING") {
		return true;
	}
	return (
		purchase.status === "SCHEDULED_CANCEL" &&
		purchase.currentPeriodEnd !== null &&
		purchase.currentPeriodEnd > now
	);
}

export function isManagedSource(source: EntitlementSource): boolean {
	return source.kind === "provider";
}

/**
 * Combine entitlement sources with live provider subscriptions. Dunning
 * subscriptions grant no access but still own their credits.
 */
export function buildCreditSources(
	entitlement: { planId: PlanId; sources?: EntitlementSource[] },
	managingRows: readonly CreditPurchase[],
	now: Date,
	meterKeys?: readonly string[],
	/** Null for a personal owner, or when not needed. */
	memberCount: number | null = null,
): CreditSources {
	const managing = managingRows.filter(
		(sub) =>
			!isInactiveManualPurchase(sub) && !isAddonPlan(planIdOfPurchase(sub)),
	);
	const unmapped = managing.filter((sub) => planIdOfPurchase(sub) === null);
	let access: EntitlementSource[];
	if (entitlement.sources && entitlement.sources.length > 0) {
		access = entitlement.sources;
	} else {
		// A resolver-built entitlement: the live subscription's plan if any, else the
		// entitlement's plan granted lazily.
		const live =
			managing.find((sub) => isAccessGating(sub, now)) ?? managing[0];
		access = [
			live
				? {
						// A manual row is granted lazily, never by webhooks.
						kind: subscriptionSourceKind({
							provider: live.provider ?? "provider",
						}),
						planId: planIdOfPurchase(live) ?? entitlement.planId,
						tier: planIdToTier(planIdOfPurchase(live) ?? entitlement.planId),
						purchaseId: live.id,
						subscriptionId: live.subscriptionId ?? null,
						provider: live.provider,
						status: live.status,
						periodEnd: live.currentPeriodEnd,
					}
				: {
						kind: "free",
						planId: entitlement.planId,
						tier: planIdToTier(entitlement.planId),
					},
		];
	}
	const known = new Set(access.map((s) => s.purchaseId).filter(Boolean));
	const dunning = managing
		.filter((sub) => !known.has(sub.id) && !isAccessGating(sub, now))
		.map((sub) =>
			toSubscriptionSource({
				...sub,
				provider: sub.provider ?? "provider",
				quantity: sub.quantity ?? 1,
			}),
		)
		.filter((s): s is EntitlementSource => s !== null);
	const sources = [...access, ...dunning];
	const seats = sources.map((s) => seatsOfSource(s, memberCount));
	const merged = mergeCredits(
		sources.map((s, i) => ({
			planId: s.planId,
			managed: isManagedSource(s),
			seats: seats[i],
		})),
		meterKeys,
	);
	return {
		planId: entitlement.planId,
		sources,
		access,
		managing,
		merged,
		unmapped,
		seats,
	};
}

/** The billed quantity of a seat-based plan, else the org's member count; 1 personally. */
export function seatsOfSource(
	source: Pick<EntitlementSource, "planId" | "quantity">,
	memberCount: number | null,
): number {
	if (PLANS[source.planId]?.seatBased && source.quantity) {
		return Math.max(1, source.quantity);
	}
	return Math.max(1, memberCount ?? 1);
}

const isPerSeat = (grant: CreditGrant | undefined) =>
	typeof grant === "object" && grant !== null;

function needsMemberCount(
	sources: readonly EntitlementSource[],
	meterKeys?: readonly string[],
): boolean {
	for (const source of sources) {
		const grants = (CREDITS[source.planId] ?? {}) as Record<
			string,
			CreditGrant
		>;
		const keys = meterKeys ?? Object.keys(grants);
		for (const key of keys) {
			if (!grants[key]) continue;
			const meter = getMeter(key);
			if (meter && meterOrganizationConfig(meter).allocation === "perMember") {
				return true;
			}
			if (
				isPerSeat(grants[key]) &&
				!(PLANS[source.planId]?.seatBased && source.quantity)
			) {
				return true;
			}
		}
	}
	return false;
}

/** The member's share of a "perMember" meter; undefined for unlimited or ungranted meters. */
export function memberShareOf(
	state: CreditSources,
	meterKey: string,
): number | undefined {
	const entry = state.merged[meterKey];
	const leader = leaderOf(state, meterKey);
	if (!entry || !leader || entry.amount === "unlimited") return undefined;
	const grant = (CREDITS[leader.planId] as Record<string, CreditGrant>)?.[
		meterKey
	];
	if (typeof grant === "object" && grant !== null) {
		return Math.max(0, Math.floor(grant.perSeat));
	}
	const seats = state.seats[entry.leader] ?? 1;
	return Math.floor(entry.amount / Math.max(1, seats));
}

export function isPerSeatLed(state: CreditSources, meterKey: string): boolean {
	const leader = leaderOf(state, meterKey);
	if (!leader) return false;
	return isPerSeat(
		(CREDITS[leader.planId] as Record<string, CreditGrant>)?.[meterKey],
	);
}

export async function loadCreditSources(
	owner: PurchaseOwner,
	options: { now?: Date; meterKeys?: readonly string[] } = {},
): Promise<CreditSources> {
	const now = options.now ?? new Date();
	const [entitlement, managing] = await Promise.all([
		"organizationId" in owner
			? getOrgEntitlement(owner.organizationId)
			: getUserEntitlement(owner.userId),
		getCreditManagingSubscriptionsForOwner(owner, now),
	]);
	const draft = buildCreditSources(
		entitlement,
		managing,
		now,
		options.meterKeys,
	);
	// Only then: one extra query.
	if (
		!("organizationId" in owner) ||
		!needsMemberCount(draft.sources, options.meterKeys)
	) {
		return draft;
	}
	const memberCount = await countOrganizationMembers(owner.organizationId);
	return buildCreditSources(
		entitlement,
		managing,
		now,
		options.meterKeys,
		memberCount,
	);
}

export function leaderOf(
	state: CreditSources,
	meterKey: string,
): EntitlementSource | undefined {
	const entry = state.merged[meterKey];
	return entry ? state.sources[entry.leader] : undefined;
}

/** The only meters this subscription's webhook grant or renewal reset may touch. */
export function metersLedBy(
	state: CreditSources,
	subscriptionPurchaseId: string,
): string[] {
	return Object.keys(state.merged).filter(
		(key) => leaderOf(state, key)?.purchaseId === subscriptionPurchaseId,
	);
}

/** `null` when the owner's plans don't include it (yet): its own plan applies. */
export function metersLedBySubscription(
	state: CreditSources,
	subscriptionId: string,
): Set<string> | null {
	const index = state.sources.findIndex(
		(s) => s.subscriptionId === subscriptionId,
	);
	if (index < 0) return null;
	return new Set(
		Object.entries(state.merged)
			.filter(([, entry]) => entry.leader === index)
			.map(([key]) => key),
	);
}
