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
 * An owner holding several plans gets, per meter, the most generous grant
 * of them — once, from the leading plan (`./credit-sources`), never the
 * sum. Meters a provider subscription leads stay with its webhooks.
 *
 * Owners with a live subscription (incl. dunning: PAST_DUE, PAUSED) are
 * never treated as free. Their ended balance self-heals to the
 * subscription's current period when the provider row already shows it.
 * There is no grace: an ended period without a new provider period is
 * over — consumption stops until the renewal arrives.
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
	getOrganizationOwnerUserId,
	type PurchaseOwner,
	raiseRecurringGrantTx,
	takeOverPlanGrantTx,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import {
	LIMITS,
	type LimitValue,
	PLANS,
	type PlanId,
	paymentsConfig,
} from "./config";
import {
	type CreditPurchase,
	isAccessGating,
	isManagedSource,
	isPerSeatLed,
	leaderOf,
	loadCreditSources,
	memberShareOf,
} from "./credit-sources";
import { getUserEntitlement } from "./entitlements";

const log = createLogger({ scope: "payments:plan-credits" });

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
	 * The owner holds an access-granting provider subscription that is not
	 * a trial — the condition for overage on a meter that allows it.
	 */
	overageEligible: boolean;
	/** Meters this call granted a fresh period for (plan grant or self-heal). */
	granted: string[];
	/** Meters whose free organization grant the per-creator cap refused. */
	capped: string[];
	/**
	 * Organization owners: each requested meter's per-member share (the
	 * leading plan's `{ perSeat }` amount, or its grant split across the
	 * seats) — what a "perMember" meter gives one member per period.
	 */
	memberShares: Record<string, number>;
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

const ownerParams = (owner: PlanCreditsOwner) =>
	"organizationId" in owner
		? { organizationId: owner.organizationId }
		: { userId: owner.userId };

const ownerScope = (owner: PlanCreditsOwner) =>
	"organizationId" in owner ? "organization" : "user";

/**
 * The creator (owner) of an organization and their free-org grant cap —
 * looked up once, on first use.
 */
function memoizeCreator(
	organizationId: string,
): () => Promise<{ creatorUserId: string; cap: number } | null> {
	let pending: Promise<{ creatorUserId: string; cap: number } | null> | null =
		null;
	return () => {
		pending ??= (async () => {
			const creatorUserId = await getOrganizationOwnerUserId(organizationId);
			if (!creatorUserId) {
				log.warn("organization has no owner — free credits not granted");
				return null;
			}
			const { planId } = await getUserEntitlement(creatorUserId);
			return { creatorUserId, cap: orgGrantCapFor(planId) };
		})();
		return pending;
	};
}

/** Organizations a creator may hold a free plan grant for, per period. */
function orgGrantCapFor(creatorPlanId: PlanId): number {
	// Widened: an app whose plans all set a number (no "unlimited") narrows
	// LIMITS' literal type until the comparison below would not compile.
	const limit = LIMITS[creatorPlanId]?.organizations as LimitValue | undefined;
	if (limit === "unlimited") return Number.MAX_SAFE_INTEGER;
	return typeof limit === "number" ? limit : 0;
}

/**
 * Self-heal for a meter a provider subscription leads: the subscription
 * already carries a new period (`currentPeriodEnd` in the future) while
 * the balance still holds an ended one — the renewal webhook was lost or
 * is late. Grants that period; the later webhook for the same period is a
 * no-op (compare-and-swap on the period end).
 */
async function selfHealMeter(
	owner: PlanCreditsOwner,
	meterKey: string,
	amount: number,
	subscription: CreditPurchase,
	now: Date,
	perSeat: boolean,
): Promise<boolean> {
	const periodEnd = subscription.currentPeriodEnd;
	if (!periodEnd || periodEnd <= now || !isAccessGating(subscription, now)) {
		return false;
	}
	const balance = await getCreditBalance({ ...ownerParams(owner), meterKey });
	if (balance && balance.recurringPeriodEnd > now) {
		// A running lazy plan grant (the plan that led before) hands over to
		// the subscription that leads now.
		if (
			await takeOverPlanGrantTx({
				...ownerParams(owner),
				meterKey,
				amount,
				periodEnd,
				now,
			})
		) {
			return true;
		}
		// Per-seat pool: seats grew inside the running period — raise the
		// grant to match (never lowers it; the renewal applies a decrease).
		if (perSeat && balance.recurringGranted < amount) {
			return raiseRecurringGrantTx({
				...ownerParams(owner),
				meterKey,
				amount,
				periodEnd: balance.recurringPeriodEnd,
			});
		}
		return false;
	}
	await grantRecurringCredits({
		...ownerParams(owner),
		meterKey,
		amount,
		periodEnd,
	});
	return true;
}

/**
 * Make sure the owner's recurring balances reflect the plans it holds.
 * Per meter the most generous grant of all held plans applies, granted
 * once from its leading plan (`./credit-sources`):
 * - led by a provider subscription (also PAST_DUE / PAUSED): its webhooks
 *   manage the credits — no plan grant; a missed renewal self-heals to
 *   the subscription's current period (no grace for an ended period);
 * - led by any other plan (free, lifetime, manual): grants that amount
 *   for a new rolling period when the current one is missing, ended, or
 *   not a grant of this amount (a running manual grant stays); free
 *   organizations are capped per creator.
 * Idempotent and safe under concurrent calls (one grant per period).
 *
 * `meterKeys` limits the work to the meters about to be consumed.
 * No grants when credits are disabled.
 */
export async function ensurePlanCredits(
	owner: PlanCreditsOwner,
	options: { meterKeys?: string[]; now?: Date } = {},
): Promise<PlanCreditsState> {
	const now = options.now ?? new Date();
	const credits = await loadCreditSources(owner, {
		now,
		...(options.meterKeys && { meterKeys: options.meterKeys }),
	});
	const { merged } = credits;
	const keys = options.meterKeys ?? Object.keys(merged);
	const state: PlanCreditsState = {
		planId: credits.planId,
		unlimitedMeters: keys.filter((key) => merged[key]?.amount === "unlimited"),
		managedBySubscription: credits.managing.length > 0,
		overageEligible:
			credits.access.some(
				(s) => isManagedSource(s) && s.status !== "TRIALING",
			) ||
			credits.unmapped.some(
				(sub) => isAccessGating(sub, now) && sub.status !== "TRIALING",
			),
		granted: [],
		capped: [],
		memberShares: {},
	};
	if ("organizationId" in owner) {
		for (const key of keys) {
			const share = memberShareOf(credits, key);
			if (share !== undefined) state.memberShares[key] = share;
		}
	}
	if (!paymentsConfig.creditsEnabled) return state;

	const lazy: {
		key: string;
		amount: number;
		planId: PlanId;
		perSeat: boolean;
	}[] = [];
	for (const key of keys) {
		const entry = merged[key];
		const leader = leaderOf(credits, key);
		if (!entry || !leader || entry.amount === "unlimited") continue;
		if (!getMeter(key)) continue;
		if (isManagedSource(leader)) {
			const subscription = credits.managing.find(
				(sub) => sub.id === leader.purchaseId,
			);
			if (
				subscription &&
				(await selfHealMeter(
					owner,
					key,
					entry.amount,
					subscription,
					now,
					isPerSeatLed(credits, key),
				))
			) {
				state.granted.push(key);
			}
			continue;
		}
		lazy.push({
			key,
			amount: entry.amount,
			planId: leader.planId,
			perSeat: isPerSeatLed(credits, key),
		});
	}
	if (state.granted.length > 0) {
		log.warn("self-healed subscription credits (renewal not synced)", {
			meters: state.granted,
			scope: ownerScope(owner),
		});
	}
	// A live subscription of an unknown product owns the credits (the
	// pre-merge rule) — never grant a plan period on top of it.
	if (lazy.length === 0 || credits.unmapped.length > 0) return state;

	// Free organizations: capped per creator (the org's owner). Looked up
	// only when a grant is actually due — never on the consume fast path.
	const freeLed = lazy.some((m) => PLANS[m.planId]?.billingType === "free");
	const creatorResolver =
		"organizationId" in owner && freeLed
			? memoizeCreator(owner.organizationId)
			: null;

	const lazyGranted: string[] = [];
	for (const { key, amount, planId, perSeat } of lazy) {
		const isFree = PLANS[planId]?.billingType === "free";
		const result = await ensurePlanRecurringCreditsTx({
			...ownerParams(owner),
			meterKey: key,
			amount,
			periodEnd: planPeriodEnd(key, now),
			now,
			metadata: { planId },
			...(perSeat && { growOnly: true }),
			...(isFree &&
				creatorResolver && {
					orgGrantCap: {
						since: planPeriodStart(key, now),
						resolve: creatorResolver,
					},
				}),
		});
		if (result === "granted") {
			state.granted.push(key);
			lazyGranted.push(key);
		}
		if (result === "capped") state.capped.push(key);
	}
	if (lazyGranted.length > 0) {
		log.info("granted plan credits", {
			planId: credits.planId,
			meters: lazyGranted,
			scope: ownerScope(owner),
		});
	}
	if (state.capped.length > 0) {
		log.warn("free organization credits capped for the creator", {
			meters: state.capped,
		});
	}
	return state;
}

/**
 * The one helper every meter consumer calls before `consumeCredits` /
 * `checkCredits`: grants a due plan period and tells whether the meter is
 * unlimited for this owner (pass it on as `unlimited`) and whether the
 * owner may go into overage (an access-granting, non-trial provider
 * subscription — pass it on as `allowOverage`; the meter must allow it
 * too).
 */
export async function ensureCreditsBeforeConsume(
	owner: PlanCreditsOwner,
	meterKey: string,
): Promise<{
	unlimited: boolean;
	planId: PlanId;
	overageEligible: boolean;
	/** Organization owners: the member share of the meter (pass it on as `memberIncluded`). */
	memberIncluded?: number;
}> {
	const state = await ensurePlanCredits(owner, { meterKeys: [meterKey] });
	const memberIncluded = state.memberShares[meterKey];
	return {
		unlimited: state.unlimitedMeters.includes(meterKey),
		planId: state.planId,
		overageEligible: state.overageEligible,
		...(memberIncluded !== undefined && { memberIncluded }),
	};
}

export type PlanCreditBalanceSummary = CreditBalanceSummary & {
	/** The owner's plan grants this meter "unlimited". */
	unlimited: boolean;
};

/**
 * Balance summary for display: runs `ensurePlanCredits` first so a free
 * owner sees the granted plan credits, not an empty balance, and marks
 * the plan's unlimited meters.
 */
export async function getPlanCreditBalanceSummary(
	owner: PlanCreditsOwner,
): Promise<PlanCreditBalanceSummary[]> {
	const { unlimitedMeters } = await ensurePlanCredits(owner);
	const summary = await getCreditBalanceSummary(ownerParams(owner));
	return summary.map((meter) => ({
		...meter,
		unlimited: unlimitedMeters.includes(meter.meterKey),
	}));
}
