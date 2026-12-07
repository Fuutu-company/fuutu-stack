/**
 * Lazy plan credits for plans no webhook grants (free, lifetime, manual, ended
 * subscriptions), plus the self-heal for late renewals. Per meter the most
 * generous held plan leads (never the sum). No grace for an ended period. Free
 * organizations are capped per creator so recreating one mints nothing.
 * Server-only. Docs: payments/credits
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
	/** Meters the plan grants as "unlimited". */
	unlimitedMeters: string[];
	/** A live provider subscription (incl. PAST_DUE / PAUSED) manages the credits. */
	managedBySubscription: boolean;
	/** Holds a granting, non-trial provider subscription: the condition for overage. */
	overageEligible: boolean;
	/** Meters this call granted a fresh period for. */
	granted: string[];
	capped: string[];
	/** Organization owners: each meter's per-member share per period. */
	memberShares: Record<string, number>;
};

export function planPeriodEnd(meterKey: string, now: Date): Date {
	const end = new Date(now);
	if (getMeter(meterKey)?.resetOn === "year") {
		end.setUTCFullYear(end.getUTCFullYear() + 1);
	} else {
		end.setUTCMonth(end.getUTCMonth() + 1);
	}
	return end;
}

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

function orgGrantCapFor(creatorPlanId: PlanId): number {
	// Widened: a LIMITS literal type without "unlimited" would break the comparison.
	const limit = LIMITS[creatorPlanId]?.organizations as LimitValue | undefined;
	if (limit === "unlimited") return Number.MAX_SAFE_INTEGER;
	return typeof limit === "number" ? limit : 0;
}

/**
 * The subscription already has a new period but the balance holds an ended one
 * (renewal webhook lost or late): grant it. The later webhook is a no-op (CAS on the period end).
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
		// A running lazy grant hands over to the subscription that leads now.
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
		// Seats grew mid-period: raise the grant (never lower; renewal applies a decrease).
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
 * Make sure the owner's recurring balances reflect the plans it holds. Meters a
 * provider subscription leads are left to its webhooks (with self-heal); others
 * get a rolling-period grant. Idempotent under concurrent calls.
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
	// A live subscription of an unknown product owns the credits: never grant on top.
	if (lazy.length === 0 || credits.unmapped.length > 0) return state;

	// Looked up only when a grant is due, never on the consume fast path.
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
 * Call before `consumeCredits` / `checkCredits`: grants a due period and returns
 * `unlimited`, `allowOverage` and `memberIncluded` to pass on.
 */
export async function ensureCreditsBeforeConsume(
	owner: PlanCreditsOwner,
	meterKey: string,
): Promise<{
	unlimited: boolean;
	planId: PlanId;
	overageEligible: boolean;
	/** Organization owners: pass it on as `memberIncluded`. */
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
	unlimited: boolean;
};

/** Balance summary for display; grants due plan credits first. */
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
