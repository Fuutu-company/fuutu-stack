/**
 * Entitlement resolution — owner-scoped "what can this account do" answers.
 *
 * There is no entitlement table: the polymorphic Purchase rows
 * (userId XOR organizationId) stay the source of truth and resolve live
 * through `resolvePlanSources`. An owner may hold several plans at once
 * (purchased, lifetime, manual, the free baseline): every limit and
 * feature is the MOST GENEROUS value across all of them, per key
 * (`./merge`). An app replaces that computation with
 * `registerEntitlementResolver` (./extensions). Server-only — that path
 * imports config.server (env) and @fuutu/db.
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
	/**
	 * The plan shown as "the" plan (badges, billing): the highest tier
	 * among `sources`, billing truth first on a tie. Gates must not read
	 * `LIMITS[planId]` — use `limits`, which merges every held plan.
	 */
	planId: PlanId;
	tier: PlanTier;
	/** Flat feature ids (e.g. "api_webhooks") — union over every held plan. */
	features: string[];
	/**
	 * Per-resource caps — per key the most generous value across every
	 * held plan (`false` < numbers < "unlimited"). Not necessarily
	 * `LIMITS[planId]`: a second plan can raise a single key.
	 */
	limits: PlanLimits;
	/**
	 * Member seat cap; `null` = unlimited. Default: the plan's
	 * `membersPerOrg` (`false` → 0). Seat gates read this, not LIMITS.
	 */
	seatsTotal: number | null;
	/**
	 * Every plan the owner holds right now — provider and manual
	 * subscriptions, a lifetime plan, the free baseline. Absent on an
	 * entitlement a registered resolver built without `defaults()`.
	 */
	sources?: EntitlementSource[];
	/** True when a manually assigned plan is among `sources`. */
	hasManual?: boolean;
};

/**
 * Merge the held plans into one entitlement: most generous limit per key,
 * union of features, the highest-tier plan as the display plan.
 */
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

/**
 * Resolve an organization's own entitlement from every plan it holds
 * (merged, most generous per key). The org's members are never consulted
 * — org billing is authoritative. Without a purchase the free plan
 * applies. A registered `org` resolver replaces this computation.
 */
export async function getOrgEntitlement(
	organizationId: string,
): Promise<Entitlement> {
	const resolve = getEntitlementResolver()?.org;
	const defaults = () => defaultOrgEntitlement(organizationId);
	return resolve ? resolve(organizationId, defaults) : defaults();
}

/**
 * Resolve the entitlement that applies to a user right now.
 *
 * Precedence:
 *  1. `opts.activeOrganizationId` provided → the organization's
 *     entitlement wins (org billing governs activity inside that org,
 *     even when the user also holds a personal purchase).
 *  2. The user's own active purchase → personal entitlement.
 *  3. "free" plan fallback when the resolved owner has no active
 *     subscription.
 * A registered `user` resolver replaces step 2–3.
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

/**
 * Feature check for an owner. When both ids are given the organization
 * wins — same precedence as getUserEntitlement. Returns false when no
 * owner is resolvable.
 */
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
