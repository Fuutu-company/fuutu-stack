/**
 * Entitlements resolve live from Purchase rows (no table). With several held
 * plans every limit and feature is the most generous value per key. Server-only.
 * Docs: payments/entitlements
 */

import type { PlanId, PlanLimits, PlanTier } from "./config";
import { getEntitlementResolver } from "./extensions";
import { planIdToTier } from "./features";
import { mergeFeatureIds, mergeLimits, pickDisplaySource } from "./merge";
import {
	type EntitlementSource,
	freeSource,
	resolvePlanSources,
} from "./plan-sources";

export type { EntitlementSource } from "./plan-sources";

export type EntitlementScope = "user" | "organization";

export type Entitlement = {
	scope: EntitlementScope;
	ownerId: string;
	/** Display plan (highest tier). Gates must read `limits`, not `LIMITS[planId]`. */
	planId: PlanId;
	tier: PlanTier;
	/** Union over every held plan. */
	features: string[];
	/** Most generous value per key across held plans. */
	limits: PlanLimits;
	/** Member seat cap (`null` = unlimited). Seat gates read this, not LIMITS. */
	seatsTotal: number | null;
	/** Every plan held right now; absent when a resolver built it without `defaults()`. */
	sources?: EntitlementSource[];
	hasManual?: boolean;
};

/** Merge held plans: most generous limit per key, union of features, highest tier displayed. */
export function entitlementFromSources(
	scope: EntitlementScope,
	ownerId: string,
	sources: readonly EntitlementSource[],
): Entitlement {
	const held = sources.length > 0 ? [...sources] : [freeSource()];
	const shown = held[pickDisplaySource(held)] ?? freeSource();
	const planIds = held.map((s) => s.planId);
	const limits = mergeLimits(planIds);
	return {
		scope,
		ownerId,
		planId: shown.planId,
		tier: planIdToTier(shown.planId),
		features: mergeFeatureIds(planIds),
		limits,
		seatsTotal: toSeatsTotal(limits.membersPerOrg),
		sources: held,
		hasManual: held.some((s) => s.kind === "manual"),
	};
}

function toSeatsTotal(cap: PlanLimits["membersPerOrg"]): number | null {
	if (cap === "unlimited") return null;
	return cap === false ? 0 : cap;
}

async function defaultOrgEntitlement(
	organizationId: string,
): Promise<Entitlement> {
	const sources = await resolvePlanSources({ organizationId });
	return entitlementFromSources("organization", organizationId, sources);
}

async function defaultUserEntitlement(userId: string): Promise<Entitlement> {
	const sources = await resolvePlanSources({ userId });
	return entitlementFromSources("user", userId, sources);
}

/** An organization's entitlement; its members are never consulted. Free plan without a purchase. */
export async function getOrgEntitlement(
	organizationId: string,
): Promise<Entitlement> {
	const resolve = getEntitlementResolver()?.org;
	const defaults = () => defaultOrgEntitlement(organizationId);
	return resolve ? resolve(organizationId, defaults) : defaults();
}

/**
 * The entitlement that applies to a user now: the active organization's when
 * given (even if the user holds a personal plan), else their own, else free.
 */
export async function getUserEntitlement(
	userId: string,
	opts?: { activeOrganizationId?: string | null },
): Promise<Entitlement> {
	const organizationId = opts?.activeOrganizationId ?? null;
	if (organizationId) {
		return getOrgEntitlement(organizationId);
	}
	const resolve = getEntitlementResolver()?.user;
	const defaults = () => defaultUserEntitlement(userId);
	return resolve ? resolve(userId, defaults) : defaults();
}

/** Feature check; with both ids the organization wins. False when no owner resolves. */
export async function hasFeature(
	owner: { userId?: string; organizationId?: string },
	feature: string,
): Promise<boolean> {
	const entitlement = owner.organizationId
		? await getOrgEntitlement(owner.organizationId)
		: owner.userId
			? await getUserEntitlement(owner.userId)
			: null;
	return entitlement?.features.includes(feature) ?? false;
}
