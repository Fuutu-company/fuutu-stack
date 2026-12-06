/**
 * Credit sources — which held plan grants each meter's recurring credits.
 *
 * An owner may hold several plans (`./plan-sources`). Per meter the most
 * generous grant applies, granted ONCE from the "leading" plan
 * (`mergeCredits` in `./merge`): a provider subscription leads through its
 * webhooks (activation grant, renewal reset); any other leader (free
 * baseline, lifetime, manual plan) is granted lazily on a rolling period
 * by `ensurePlanCredits`. A plan that does not lead a meter never grants
 * or resets it. Server-only.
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

/** A stored subscription row, as far as credits are concerned. */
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
	/** Every plan that counts for credits — access-granting plus dunning subscriptions. */
	sources: EntitlementSource[];
	/** Access-granting sources only (gates, overage). */
	access: EntitlementSource[];
	/** Live provider-managed subscriptions (incl. PAST_DUE / PAUSED), add-ons excluded. */
	managing: CreditPurchase[];
	/** Per meter: most generous recurring grant + the index of its leading source. */
	merged: Record<string, MergedCredit>;
	/** Seats each source counts for `{ perSeat }` grants (aligned with `sources`). */
	seats: number[];
	/**
	 * Live provider subscriptions whose product maps to no catalog plan
	 * (a retired or misconfigured product). They keep the pre-merge rule:
	 * the provider owns the owner's credits — no lazy plan grant.
	 */
	unmapped: CreditPurchase[];
};

/** Whether a stored subscription grants access right now. */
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

/** A source whose credits a provider's webhooks grant and renew. */
export function isManagedSource(source: EntitlementSource): boolean {
	return source.kind === "provider";
}

/**
 * Combine the entitlement's sources with the live provider subscriptions.
 * Dunning subscriptions (PAST_DUE, PAUSED) grant no access but still own
 * their credits — they count as managed credit sources. An entitlement a
 * registered resolver built without sources counts as one plan, managed
 * when the owner has a live provider subscription (the pre-merge rule).
 */
export function buildCreditSources(
	entitlement: { planId: PlanId; sources?: EntitlementSource[] },
	managingRows: readonly CreditPurchase[],
	now: Date,
	meterKeys?: readonly string[],
	/** The org's member count (null: a personal owner, or not needed). */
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
		// A resolver-built entitlement: one plan, the live subscription's
		// when there is one (its webhooks own the credits), else the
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

/**
 * Seats a source counts: the billed quantity of a seat-based plan, else
 * the organization's member count; 1 for a personal owner.
 */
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

/**
 * Whether the org's member count matters for these sources and meters: a
 * `{ perSeat }` grant not billed by quantity, or a "perMember" meter
 * (its share is the grant split across the seats).
 */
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

/**
 * The acting member's share of a "perMember" meter: the leading plan's
 * `{ perSeat }` amount, or its grant split across its seats. Undefined
 * for unlimited and ungranted meters.
 */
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

/** Whether a meter's leading grant is `{ perSeat }` (grows with seats). */
export function isPerSeatLed(state: CreditSources, meterKey: string): boolean {
	const leader = leaderOf(state, meterKey);
	if (!leader) return false;
	return isPerSeat(
		(CREDITS[leader.planId] as Record<string, CreditGrant>)?.[meterKey],
	);
}

/** Load the credit sources of an owner (entitlement + live subscriptions). */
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
	// Per-seat grants and per-member meters of an org need its member
	// count — one extra query, only then.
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

/** The leading source of a meter, if any plan grants it. */
export function leaderOf(
	state: CreditSources,
	meterKey: string,
): EntitlementSource | undefined {
	const entry = state.merged[meterKey];
	return entry ? state.sources[entry.leader] : undefined;
}

/**
 * Meters whose recurring credits the given subscription leads — the only
 * meters its webhook grant or renewal reset may touch. A subscription the
 * sources do not know (the merge has no entry for it yet) leads nothing.
 */
export function metersLedBy(
	state: CreditSources,
	subscriptionPurchaseId: string,
): string[] {
	return Object.keys(state.merged).filter(
		(key) => leaderOf(state, key)?.purchaseId === subscriptionPurchaseId,
	);
}

/**
 * Meters a provider subscription (by its provider subscription id) leads.
 * `null` when the owner's plans do not include it (yet) — the caller then
 * applies the subscription's own plan, the single-plan rule.
 */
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
