/**
 * Plan credits that no subscription webhook grants — and the safety nets
 * around the ones it does.
 *
 * Subscription plans get their recurring credits from the provider sync
 * (activation grant, renewal reset — `sync.ts`). Every other plan — the
 * free plan, a lifetime one-time plan, an owner whose subscription ended —
 * never produces a provider event, so its `CREDITS[planId]` would stay
 * ungranted. `ensurePlanCredits` grants them lazily, right before a consume
 * or a balance read, on a rolling period (`now` → +1 month, or +1 year for
 * a `resetOn: "year"` meter).
 *
 * Owners with a live subscription (incl. dunning: PAST_DUE, PAUSED) are
 * never treated as free. Their ended balance self-heals to the
 * subscription's current period when the provider row already shows it,
 * and they keep a grace window (`paymentsConfig.creditGraceDays`) on the
 * previous allowance until the renewal webhook lands.
 *
 * Organizations on a free plan are capped per creator: at most
 * `LIMITS[creatorPlan].organizations` organizations of one owner receive a
 * free grant per period — deleting and recreating an organization does not
 * mint new credits.
 *
 * Server-only (DB).
 */

import {
	type CreditBalanceSummary,
	getCreditBalanceSummary,
	grantRecurringCredits,
} from "@fuutu/credits";
import { getMeter } from "@fuutu/credits/meters";
import {
	ensurePlanRecurringCreditsTx,
	getCreditBalance,
	getCreditManagingSubscriptionsForOwner,
	getOrganizationOwnerUserId,
	type PurchaseOwner,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import {
	getPlanSubscription,
	isAddonPlan,
	planIdOfPurchase,
} from "./billing-policy";
import { CREDITS, LIMITS, PLANS, type PlanId, paymentsConfig } from "./config";
import { getOrgEntitlement, getUserEntitlement } from "./entitlements";

const log = createLogger({ scope: "payments:plan-credits" });

const DAY_MS = 24 * 60 * 60 * 1000;

export type PlanCreditsOwner = PurchaseOwner;

export type PlanCreditsState = {
	planId: PlanId;
	/** Meters the plan grants as "unlimited" — never blocked, never counted down. */
	unlimitedMeters: string[];
	/**
	 * True when a live provider subscription (incl. PAST_DUE / PAUSED)
	 * manages the credits — no lazy plan grant.
	 */
	managedBySubscription: boolean;
	/**
	 * How long an ended recurring period stays spendable for this owner —
	 * `creditGraceDays` with a live subscription, else 0. Pass it on to
	 * `consumeCredits` / `checkCredits` / `getCreditBalanceSummary`.
	 */
	recurringGraceMs: number;
	/** Meters this call granted a fresh period for (plan grant or self-heal). */
	granted: string[];
	/** Meters whose free organization grant the per-creator cap refused. */
	capped: string[];
};

/** End of a rolling plan period that starts at `now`. */
export function planPeriodEnd(meterKey: string, now: Date): Date {
	const end = new Date(now);
	if (getMeter(meterKey)?.resetOn === "year") {
		end.setUTCFullYear(end.getUTCFullYear() + 1);
	} else {
		end.setUTCMonth(end.getUTCMonth() + 1);
	}
	return end;
}

/** Start of the rolling window that ends at `now` (inverse of planPeriodEnd). */
function planPeriodStart(meterKey: string, now: Date): Date {
	const start = new Date(now);
	if (getMeter(meterKey)?.resetOn === "year") {
		start.setUTCFullYear(start.getUTCFullYear() - 1);
	} else {
		start.setUTCMonth(start.getUTCMonth() - 1);
	}
	return start;
}

async function planIdForOwner(owner: PlanCreditsOwner): Promise<PlanId> {
	const entitlement =
		"organizationId" in owner
			? await getOrgEntitlement(owner.organizationId)
			: await getUserEntitlement(owner.userId);
	return entitlement.planId;
}

const ownerParams = (owner: PlanCreditsOwner) =>
	"organizationId" in owner
		? { organizationId: owner.organizationId }
		: { userId: owner.userId };

const ownerScope = (owner: PlanCreditsOwner) =>
	"organizationId" in owner ? "organization" : "user";

function numericGrants(
	planId: PlanId | null,
	keys: string[],
): { key: string; grant: number }[] {
	const planCredits = (planId ? CREDITS[planId] : undefined) ?? {};
	return keys.flatMap((key) => {
		const grant = planCredits[key];
		return typeof grant === "number" && grant > 0 && getMeter(key)
			? [{ key, grant }]
			: [];
	});
}

/** Organizations a creator may hold a free plan grant for, per period. */
function orgGrantCapFor(creatorPlanId: PlanId): number {
	const limit = LIMITS[creatorPlanId]?.organizations;
	if (limit === "unlimited") return Number.MAX_SAFE_INTEGER;
	return typeof limit === "number" ? limit : 0;
}

/**
 * Self-heal for a managed owner: an access-gating subscription whose
 * provider row already carries a new period (`currentPeriodEnd` in the
 * future) while the balance still holds an ended one — the renewal webhook
 * was lost or is late. Grants that period; the later webhook for the same
 * period is a no-op (compare-and-swap on the period end).
 */
async function selfHealSubscriptionPeriod(
	owner: PlanCreditsOwner,
	keys: string[],
	now: Date,
): Promise<string[]> {
	const subscription = await getPlanSubscription(owner);
	const periodEnd = subscription?.currentPeriodEnd ?? null;
	if (!subscription || !periodEnd || periodEnd <= now) return [];
	const healed: string[] = [];
	for (const { key, grant } of numericGrants(
		planIdOfPurchase(subscription),
		keys,
	)) {
		const balance = await getCreditBalance({
			...ownerParams(owner),
			meterKey: key,
		});
		if (balance && balance.recurringPeriodEnd > now) continue;
		await grantRecurringCredits({
			...ownerParams(owner),
			meterKey: key,
			amount: grant,
			periodEnd,
		});
		healed.push(key);
	}
	if (healed.length > 0) {
		log.warn("self-healed subscription credits (renewal not synced)", {
			meters: healed,
			scope: ownerScope(owner),
		});
	}
	return healed;
}

/**
 * Make sure the owner's recurring balances reflect its effective plan:
 * - live subscription (ACTIVE, TRIALING, PAST_DUE, PAUSED, SCHEDULED_CANCEL
 *   in period): the provider sync manages the credits — no plan grant;
 *   self-heals a missed renewal and reports the grace window;
 * - otherwise grants `CREDITS[planId]` for a new period when the current
 *   one is missing, ended, or not a grant of this plan (a running manual
 *   grant stays); free organizations are capped per creator.
 * Idempotent and safe under concurrent calls (one grant per period).
 *
 * `meterKeys` limits the work to the meters about to be consumed.
 * No grants when credits are disabled.
 */
export async function ensurePlanCredits(
	owner: PlanCreditsOwner,
	options: { meterKeys?: string[]; now?: Date } = {},
): Promise<PlanCreditsState> {
	const planId = await planIdForOwner(owner);
	const planCredits = CREDITS[planId] ?? {};
	const keys = options.meterKeys ?? Object.keys(planCredits);
	const state: PlanCreditsState = {
		planId,
		unlimitedMeters: keys.filter((key) => planCredits[key] === "unlimited"),
		managedBySubscription: false,
		recurringGraceMs: 0,
		granted: [],
		capped: [],
	};
	if (!paymentsConfig.creditsEnabled) return state;
	const now = options.now ?? new Date();

	const managing = (
		await getCreditManagingSubscriptionsForOwner(owner, now)
	).filter((sub) => !isAddonPlan(planIdOfPurchase(sub)));
	if (managing.length > 0) {
		state.managedBySubscription = true;
		state.recurringGraceMs =
			Math.max(0, paymentsConfig.creditGraceDays) * DAY_MS;
		state.granted = await selfHealSubscriptionPeriod(owner, keys, now);
		return state;
	}

	const numeric = numericGrants(planId, keys);
	if (numeric.length === 0) return state;

	// Free organizations: capped per creator (the org's owner).
	let creator: { userId: string; cap: number } | null = null;
	if ("organizationId" in owner && PLANS[planId]?.billingType === "free") {
		const creatorUserId = await getOrganizationOwnerUserId(
			owner.organizationId,
		);
		if (!creatorUserId) {
			state.capped = numeric.map((m) => m.key);
			log.warn("organization has no owner — free credits not granted");
			return state;
		}
		creator = {
			userId: creatorUserId,
			cap: orgGrantCapFor((await getUserEntitlement(creatorUserId)).planId),
		};
	}

	for (const { key, grant } of numeric) {
		const result = await ensurePlanRecurringCreditsTx({
			...ownerParams(owner),
			meterKey: key,
			amount: grant,
			periodEnd: planPeriodEnd(key, now),
			now,
			metadata: { planId },
			...(creator && {
				orgGrantCap: {
					creatorUserId: creator.userId,
					cap: creator.cap,
					since: planPeriodStart(key, now),
				},
			}),
		});
		if (result === "granted") state.granted.push(key);
		if (result === "capped") state.capped.push(key);
	}
	if (state.granted.length > 0) {
		log.info("granted plan credits", {
			planId,
			meters: state.granted,
			scope: ownerScope(owner),
		});
	}
	if (state.capped.length > 0) {
		log.warn("free organization credits capped for the creator", {
			meters: state.capped,
			cap: creator?.cap,
		});
	}
	return state;
}

/**
 * The one helper every meter consumer calls before `consumeCredits` /
 * `checkCredits`: grants a due plan period and returns what to pass on —
 * `unlimited` and `recurringGraceMs`.
 */
export async function ensureCreditsBeforeConsume(
	owner: PlanCreditsOwner,
	meterKey: string,
): Promise<{ unlimited: boolean; planId: PlanId; recurringGraceMs: number }> {
	const state = await ensurePlanCredits(owner, { meterKeys: [meterKey] });
	return {
		unlimited: state.unlimitedMeters.includes(meterKey),
		planId: state.planId,
		recurringGraceMs: state.recurringGraceMs,
	};
}

export type PlanCreditBalanceSummary = CreditBalanceSummary & {
	/** The owner's plan grants this meter "unlimited". */
	unlimited: boolean;
};

/**
 * Balance summary for display: runs `ensurePlanCredits` first so a free
 * owner sees the granted plan credits, not an empty balance, applies the
 * same grace as consume and marks the plan's unlimited meters.
 */
export async function getPlanCreditBalanceSummary(
	owner: PlanCreditsOwner,
): Promise<PlanCreditBalanceSummary[]> {
	const { unlimitedMeters, recurringGraceMs } = await ensurePlanCredits(owner);
	const summary = await getCreditBalanceSummary({
		...ownerParams(owner),
		...(recurringGraceMs > 0 && { recurringGraceMs }),
	});
	return summary.map((meter) => ({
		...meter,
		unlimited: unlimitedMeters.includes(meter.meterKey),
	}));
}
