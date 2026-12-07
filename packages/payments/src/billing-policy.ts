// Which subscriptions stack or replace each other and which checkouts are allowed.
import {
	getActiveSubscriptionForOrganization,
	getActiveSubscriptionForUser,
	getActiveSubscriptionsForOwner,
	getPurchasesByOrganizationId,
	getPurchasesByUserId,
	getPurchasesCheckedOutByUser,
	type PurchaseOwner,
} from "@fuutu/db";
import {
	MANUAL_PROVIDER_ID,
	PLANS,
	type Plan,
	type PlanId,
	planIdOfManualPrice,
} from "./config";
import { getPlanForProductId, getPlanIdForProductId } from "./config.server";
import {
	type ActivatedSubscription,
	type CheckoutGuardContext,
	type ExistingSubscription,
	getCheckoutGuards,
	getSupersedePolicy,
	getTrialEligibilityPolicy,
	type OwnerPurchase,
	type TrialEligibilityContext,
} from "./extensions";
import { CheckoutRejectedError } from "./types";

// Widened view: the `as const` catalog only carries the keys each plan declares.
const plans: Partial<Record<PlanId, Plan>> = PLANS;

/** An add-on checkout without an active base plan. */
export const ADDON_REQUIRES_BASE = "addon_requires_base";

/** The owner already pays for this plan and interval; a second checkout would charge twice. */
export const ALREADY_SUBSCRIBED = "already_subscribed";

/** The subscription is set to cancel at period end: resume it instead. */
export const RESUME_INSTEAD = "resume_instead";

export function isAddonPlan(planId: PlanId | null | undefined): boolean {
	return planId ? plans[planId]?.addonOf !== undefined : false;
}

export function planIdOfPurchase(purchase: {
	productId: string | null;
	priceId: string;
	provider?: string;
}): PlanId | null {
	// Only a manual row maps via its price id (`manual:<planId>`).
	if (purchase.provider === MANUAL_PROVIDER_ID) {
		return planIdOfManualPrice(purchase.priceId);
	}
	return getPlanIdForProductId(purchase.productId ?? purchase.priceId) ?? null;
}

function defaultSupersedes(
	activated: ActivatedSubscription,
	existing: ExistingSubscription,
): boolean {
	return !isAddonPlan(activated.planId) && !isAddonPlan(existing.planId);
}

export async function shouldSupersede(
	activated: ActivatedSubscription,
	existing: ExistingSubscription,
): Promise<boolean> {
	const policy = getSupersedePolicy();
	const defaults = () => defaultSupersedes(activated, existing);
	return policy ? await policy(activated, existing, defaults) : defaults();
}

/** The newest access-gating subscription that is not an add-on. */
export async function getPlanSubscription(owner: PurchaseOwner) {
	const newest =
		"organizationId" in owner
			? await getActiveSubscriptionForOrganization(owner.organizationId)
			: await getActiveSubscriptionForUser(owner.userId);
	if (!newest || !isAddonPlan(planIdOfPurchase(newest))) return newest;
	const all = await getActiveSubscriptionsForOwner(owner);
	return all.find((sub) => !isAddonPlan(planIdOfPurchase(sub))) ?? null;
}

/** Like `getPlanSubscription`, but never a manual plan (no portal, cancel or plan change). */
export async function getProviderPlanSubscription(owner: PurchaseOwner) {
	const newest = await getPlanSubscription(owner);
	if (!newest || newest.provider !== MANUAL_PROVIDER_ID) return newest;
	const all = await getActiveSubscriptionsForOwner(owner);
	return (
		all.find(
			(sub) =>
				sub.provider !== MANUAL_PROVIDER_ID &&
				!isAddonPlan(planIdOfPurchase(sub)),
		) ?? null
	);
}

function grantsAccess(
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

export type CheckoutRequest = Omit<
	CheckoutGuardContext,
	"existingPurchases" | "checkoutUserPurchases" | "trial" | "skipTrial"
> & {
	/** Default false. */
	skipTrial?: boolean;
};

export type CheckoutDecision = {
	trial: boolean;
};

/** Default: one trial per plan for the owner and the checkout user anywhere; `trialOnce: false` = always. */
function defaultTrialEligible(ctx: TrialEligibilityContext): boolean {
	const plan = plans[ctx.planId];
	if (plan?.trialOnce === false) return true;
	const ofPlan = (p: OwnerPurchase) => p.planId === ctx.planId;
	return (
		!ctx.existingPurchases.some(ofPlan) &&
		!ctx.checkoutUserPurchases.some(ofPlan)
	);
}

async function decideTrial(ctx: TrialEligibilityContext): Promise<boolean> {
	const plan = plans[ctx.planId];
	const trialDays = plan?.billingType === "subscription" ? plan.trialDays : 0;
	if (!trialDays || trialDays <= 0 || ctx.skipTrial) {
		return false;
	}
	const policy = getTrialEligibilityPolicy();
	const defaults = () => defaultTrialEligible(ctx);
	return policy ? await policy(ctx, defaults) : defaults();
}

/**
 * Run the kit's checkout rules, decide the trial, then the registered guards.
 * Throws `CheckoutRejectedError` with `addon_requires_base`,
 * `already_subscribed` or `resume_instead`.
 */
export async function assertCheckoutAllowed(
	request: CheckoutRequest,
): Promise<CheckoutDecision> {
	const { owner } = request;
	const stored =
		"organizationId" in owner
			? await getPurchasesByOrganizationId(owner.organizationId)
			: await getPurchasesByUserId(owner.userId);
	const now = new Date();
	const toOwnerPurchase = (purchase: (typeof stored)[number]) => ({
		...purchase,
		planId: planIdOfPurchase(purchase),
		grantsAccess: grantsAccess(purchase, now),
	});
	const existingPurchases: OwnerPurchase[] = stored.map(toOwnerPurchase);

	const baseOf = plans[request.planId]?.addonOf;
	if (
		baseOf &&
		!existingPurchases.some((p) => p.grantsAccess && p.planId === baseOf)
	) {
		throw new CheckoutRejectedError(ADDON_REQUIRES_BASE);
	}

	if (!baseOf) {
		const samePlan = existingPurchases.filter(
			(p) =>
				p.planId === request.planId &&
				p.grantsAccess &&
				p.status !== "TRIALING" &&
				getPlanForProductId(p.productId ?? p.priceId)?.interval ===
					request.interval,
		);
		if (samePlan.length > 0) {
			throw new CheckoutRejectedError(
				samePlan.every((p) => p.status === "SCHEDULED_CANCEL")
					? RESUME_INSTEAD
					: ALREADY_SUBSCRIBED,
			);
		}
	}

	const checkoutUserPurchases: OwnerPurchase[] = (
		await getPurchasesCheckedOutByUser(request.userId)
	).map(toOwnerPurchase);
	const trialCtx: TrialEligibilityContext = {
		...request,
		skipTrial: request.skipTrial ?? false,
		existingPurchases,
		checkoutUserPurchases,
	};
	const trial = await decideTrial(trialCtx);
	const ctx: CheckoutGuardContext = { ...trialCtx, trial };
	for (const guard of getCheckoutGuards()) {
		await guard(ctx);
	}
	return { trial };
}
