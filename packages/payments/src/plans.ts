/**
 * Pricing tier builder — pure render-time logic only.
 *
 * All commercial decisions (plan IDs, prices, limits, audience visibility)
 * live in `./config`. This file only contains the i18n resolver types and
 * `buildPricingTiers()` which assembles `BuiltPricingTier[]` for the UI.
 *
 * Adding a plan:
 *   1. Add entry to `PLANS` + `LIMITS` in `./config`.
 *   2. Add `payments.plans.<id>.*` keys to every translation file.
 */

import {
	type AudienceId,
	type BillingAttachedTo,
	type BillingInterval,
	PLAN_IDS,
	PLANS,
	type Plan,
	type PlanAudience,
	type PlanId,
	paymentsConfig,
} from "./config";
import { getPricingFeaturesForPlan } from "./features";

/**
 * Minimal message shape consumed by `buildPricingTiers`. Apps pass the
 * already-loaded i18n namespace (next-intl `useMessages()` / `getMessages()`).
 */
export interface PlanTranslations {
	name: string;
	description: string;
	priceSuffix?: string;
	yearlyPriceSuffix?: string;
	/** Localized labels keyed by CatalogFeature.id — used by detailed/full variants. */
	featureLabels: Record<string, string>;
	ctaLabel: string;
}

export type PlanTranslationResolver = (id: PlanId) => PlanTranslations;

export interface BuildPricingTiersOptions {
	audience: AudienceId;
	/**
	 * Owner kind the tiers are shown to — plans it may not buy
	 * (`Plan.audience.purchase`) are left out. Default
	 * `paymentsConfig.billingAttachedTo`.
	 */
	owner?: BillingAttachedTo;
	t: PlanTranslationResolver;
	/**
	 * Per-plan CTA click handler (SaaS checkout). Takes precedence over catalog href.
	 * Receives the billing interval the UI toggle was set to — "year" only
	 * when the clicked tier has a yearly price.
	 */
	onCtaClick?: (id: PlanId, interval?: BillingInterval) => void;
	/** Per-plan href override (e.g. marketing → sign-up with plan param). */
	hrefFor?: (id: PlanId) => string | undefined;
	/** Per-plan loading state (disables CTA while a checkout is in flight). */
	loadingId?: PlanId | null;
	/** Read to screen readers on the loading plan's CTA ("Redirecting…"). */
	pendingLabel?: string;
	/** Per-plan disabled state (while another CTA is pending). */
	allDisabled?: boolean;
	/** Per-plan seat count for seat-based plans. */
	seatCountFor?: (id: PlanId) => number | undefined;
}

/**
 * Provider-agnostic pricing tier shape — kept in sync with `@fuutu/ui`'s
 * `PricingTier`. Duplicated here (shape only) to avoid a circular dep
 * between payments and ui.
 */
export interface BuiltPricingTier {
	id: string;
	name: string;
	description: string;
	price: string;
	priceSuffix?: string;
	/** Optional yearly price shown when billing toggle is switched to yearly. */
	yearlyPrice?: string;
	yearlyPriceSuffix?: string;
	/** Localized feature label strings for compact/detailed display. */
	features: string[];
	/** Parallel array of CatalogFeature ids — for matrix rendering in full variant. */
	featureIds: string[];
	highlighted?: boolean;
	ctaLabel: string;
	ctaHref?: string;
	onCtaClick?: (interval?: BillingInterval) => void;
	disabled?: boolean;
	/**
	 * Set when the caller passes `loadingId`: true on the plan whose checkout
	 * is in flight (its CTA shows a spinner at the same width).
	 */
	ctaPending?: boolean;
	ctaPendingLabel?: string;
	/** Seat count for seat-based plans (e.g. "5 seats"). */
	seatCount?: number;
}

/**
 * Build fully-localized pricing tiers for a given audience. Pure function —
 * no side effects, safe to call from Server or Client Components.
 */
export function buildPricingTiers(
	options: BuildPricingTiersOptions,
): BuiltPricingTier[] {
	const {
		audience,
		t,
		onCtaClick,
		hrefFor,
		loadingId,
		pendingLabel,
		allDisabled,
		seatCountFor,
	} = options;
	const showKey = audience === "saas" ? "showInSaas" : "showInMarketing";
	const owner = options.owner ?? paymentsConfig.billingAttachedTo;

	return PLAN_IDS.filter(
		(id) => (PLANS[id] as Plan)[showKey] && isPlanListedFor(id, owner),
	).map((planId) => {
		const plan = PLANS[planId] as Plan;
		const tr = t(planId);
		const isLoading = loadingId === planId;
		const ctaDisabled = audience === "saas" ? plan.saasCtaDisabled : false;
		const catalogHref =
			audience === "marketing" ? plan.marketingCtaHref : undefined;
		const href = hrefFor?.(planId) ?? catalogHref;
		const catalogFeatures = getPricingFeaturesForPlan(planId);
		const featureIds = catalogFeatures.map((f) => f.id);
		const features = featureIds.map((id) => tr.featureLabels[id] ?? id);

		return {
			id: planId,
			name: tr.name,
			description: tr.description,
			price: plan.displayPrice,
			priceSuffix: plan.showPriceSuffix ? tr.priceSuffix : undefined,
			yearlyPrice: plan.yearlyDisplayPrice,
			yearlyPriceSuffix: plan.yearlyShowPriceSuffix
				? tr.yearlyPriceSuffix
				: undefined,
			features,
			featureIds,
			highlighted: plan.highlight,
			ctaLabel: tr.ctaLabel,
			ctaHref: onCtaClick ? undefined : href,
			onCtaClick:
				onCtaClick && !ctaDisabled
					? (interval) => onCtaClick(planId, interval)
					: undefined,
			disabled: ctaDisabled || isLoading || (allDisabled ?? false),
			ctaPending: loadingId === undefined ? undefined : isLoading,
			ctaPendingLabel: pendingLabel,
			seatCount: seatCountFor?.(planId),
		};
	});
}

/**
 * The plan priced per seat — the first `seatBased` plan in `PLANS` order.
 * The seat selector shows its price; undefined when no plan has seats.
 * With `owner`, only a seat plan that owner kind may buy
 * (`Plan.audience.purchase`) — an assign-only plan has no seat selector.
 */
export function getSeatPlan(
	owner?: BillingAttachedTo,
): { id: PlanId; plan: Plan } | undefined {
	const id = PLAN_IDS.find(
		(planId) =>
			(PLANS[planId] as Plan).seatBased &&
			(owner === undefined || isPlanPurchasableBy(planId, owner)),
	);
	return id === undefined ? undefined : { id, plan: PLANS[id] as Plan };
}

/**
 * The plan marketing visuals showcase — the seat plan, else the first paid
 * (`subscription` / `one_time`) plan; undefined when the catalog has none.
 */
export function getShowcasePlan(): { id: PlanId; plan: Plan } | undefined {
	const seat = getSeatPlan();
	if (seat) return seat;
	const id = PLAN_IDS.find((planId) => {
		const { billingType } = PLANS[planId] as Plan;
		return billingType === "subscription" || billingType === "one_time";
	});
	return id === undefined ? undefined : { id, plan: PLANS[id] as Plan };
}

/**
 * The plan an org without a matching subscription is on — the first plan
 * with `billingType: "free"`; undefined when the catalog has none.
 */
export function getFreePlanId(): PlanId | undefined {
	return PLAN_IDS.find(
		(planId) => (PLANS[planId] as Plan).billingType === "free",
	);
}

/** `Plan.audience` with its defaults applied. */
export function getPlanAudience(planId: PlanId): Required<PlanAudience> {
	const plan = PLANS[planId] as Plan;
	const checkoutable =
		plan.billingType === "subscription" || plan.billingType === "one_time";
	return {
		purchase:
			plan.audience?.purchase ??
			(checkoutable ? [paymentsConfig.billingAttachedTo] : []),
		assign: plan.audience?.assign ?? ["user", "organization"],
	};
}

/** Whether an owner of this kind may buy the plan at checkout. */
export function isPlanPurchasableBy(
	planId: PlanId,
	owner: BillingAttachedTo,
): boolean {
	return getPlanAudience(planId).purchase.includes(owner);
}

/** Whether a system admin may assign the plan to an owner of this kind. */
export function isPlanAssignableTo(
	planId: PlanId,
	owner: BillingAttachedTo,
): boolean {
	return getPlanAudience(planId).assign.includes(owner);
}

/**
 * Whether the plan appears in pricing for this owner kind: `free` and
 * `custom` plans always (they have their own CTA), a paid plan only when
 * that owner kind may buy it — an assign-only plan never shows.
 */
export function isPlanListedFor(
	planId: PlanId,
	owner: BillingAttachedTo,
): boolean {
	const { billingType } = PLANS[planId] as Plan;
	if (billingType === "free" || billingType === "custom") return true;
	return isPlanPurchasableBy(planId, owner);
}

export type { PlanId } from "./config";
/** Re-export so consumers can use a single `@fuutu/payments/plans` import. */
export { getPricingFeaturesForPlan, planIdToTier } from "./features";
