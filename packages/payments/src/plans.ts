/**
 * Pricing tier builder (pure render-time logic). Plans live in `./config`;
 * a new plan also needs `payments.plans.<id>.*` keys in every locale.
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

/** The loaded i18n namespace (next-intl `useMessages()` / `getMessages()`). */
export interface PlanTranslations {
	name: string;
	description: string;
	priceSuffix?: string;
	yearlyPriceSuffix?: string;
	/** Keyed by CatalogFeature.id. */
	featureLabels: Record<string, string>;
	ctaLabel: string;
}

export type PlanTranslationResolver = (id: PlanId) => PlanTranslations;

export interface BuildPricingTiersOptions {
	audience: AudienceId;
	/** Owner kind the tiers are shown to; plans it may not buy are left out. */
	owner?: BillingAttachedTo;
	t: PlanTranslationResolver;
	/** SaaS checkout handler; wins over the catalog href. `interval` is "year" only when the tier has a yearly price. */
	onCtaClick?: (id: PlanId, interval?: BillingInterval) => void;
	hrefFor?: (id: PlanId) => string | undefined;
	/** Disables the CTA while a checkout is in flight. */
	loadingId?: PlanId | null;
	/** Read to screen readers on the loading plan's CTA. */
	pendingLabel?: string;
	allDisabled?: boolean;
	seatCountFor?: (id: PlanId) => number | undefined;
}

/** Same shape as `@fuutu/ui`'s `PricingTier`, duplicated to avoid a circular dep. */
export interface BuiltPricingTier {
	id: string;
	name: string;
	description: string;
	price: string;
	priceSuffix?: string;
	yearlyPrice?: string;
	yearlyPriceSuffix?: string;
	features: string[];
	/** Parallel to `features`, for the full-variant matrix. */
	featureIds: string[];
	highlighted?: boolean;
	ctaLabel: string;
	ctaHref?: string;
	onCtaClick?: (interval?: BillingInterval) => void;
	disabled?: boolean;
	/** True on the plan whose checkout is in flight (set with `loadingId`). */
	ctaPending?: boolean;
	ctaPendingLabel?: string;
	seatCount?: number;
}

/** Build localized pricing tiers. Pure — safe in Server and Client Components. */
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

/** The first `seatBased` plan (that `owner` may buy); undefined when none. */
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

/** The seat plan, else the first paid plan; for marketing visuals. */
export function getShowcasePlan(): { id: PlanId; plan: Plan } | undefined {
	const seat = getSeatPlan();
	if (seat) return seat;
	const id = PLAN_IDS.find((planId) => {
		const { billingType } = PLANS[planId] as Plan;
		return billingType === "subscription" || billingType === "one_time";
	});
	return id === undefined ? undefined : { id, plan: PLANS[id] as Plan };
}

/** The first `billingType: "free"` plan; undefined when none. */
export function getFreePlanId(): PlanId | undefined {
	return PLAN_IDS.find(
		(planId) => (PLANS[planId] as Plan).billingType === "free",
	);
}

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

export function isPlanPurchasableBy(
	planId: PlanId,
	owner: BillingAttachedTo,
): boolean {
	return getPlanAudience(planId).purchase.includes(owner);
}

export function isPlanAssignableTo(
	planId: PlanId,
	owner: BillingAttachedTo,
): boolean {
	return getPlanAudience(planId).assign.includes(owner);
}

/** `free` / `custom` plans always; a paid plan only when the owner kind may buy it. */
export function isPlanListedFor(
	planId: PlanId,
	owner: BillingAttachedTo,
): boolean {
	const { billingType } = PLANS[planId] as Plan;
	if (billingType === "free" || billingType === "custom") return true;
	return isPlanPurchasableBy(planId, owner);
}

export type { PlanId } from "./config";
export { getPricingFeaturesForPlan, planIdToTier } from "./features";
