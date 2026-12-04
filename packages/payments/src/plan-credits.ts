/**
 * Plan credits that no subscription webhook grants.
 *
 * Subscription plans get their recurring credits from the provider sync
 * (activation grant, renewal reset — `sync.ts`). Every other plan — the
 * free plan, a lifetime one-time plan, an owner whose subscription ended —
 * never produces a provider event, so its `CREDITS[planId]` would stay
 * ungranted. `ensurePlanCredits` grants them lazily, right before a consume
 * or a balance read, on a rolling period (`now` → +1 month, or +1 year for
 * a `resetOn: "year"` meter).
 *
 * Server-only (DB).
 */

import {
	type CreditBalanceSummary,
	getCreditBalanceSummary,
} from "@fuutu/credits";
import { getMeter } from "@fuutu/credits/meters";
import { ensurePlanRecurringCreditsTx, type PurchaseOwner } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { getPlanSubscription } from "./billing-policy";
import { CREDITS, type PlanId, paymentsConfig } from "./config";
import { getOrgEntitlement, getUserEntitlement } from "./entitlements";

const log = createLogger({ scope: "payments:plan-credits" });

export type PlanCreditsOwner = PurchaseOwner;

export type PlanCreditsState = {
	planId: PlanId;
	/** Meters the plan grants as "unlimited" — never blocked, never counted down. */
	unlimitedMeters: string[];
	/** True when a plan subscription renews the credits (no lazy grant). */
	managedBySubscription: boolean;
	/** Meters this call granted a fresh period for. */
	granted: string[];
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

/**
 * Make sure the owner's recurring balances reflect its effective plan:
 * grants `CREDITS[planId]` for a new period when the plan has no
 * subscription that renews it and the current period is missing, ended,
 * or not a grant of this plan. Idempotent and safe under concurrent calls
 * (one grant per period). Personal and organization owners alike.
 *
 * `meterKeys` limits the work to the meters about to be consumed.
 * No-op grants when credits are disabled.
 */
export async function ensurePlanCredits(
	owner: PlanCreditsOwner,
	options: { meterKeys?: string[]; now?: Date } = {},
): Promise<PlanCreditsState> {
	const planId = await planIdForOwner(owner);
	const planCredits = CREDITS[planId] ?? {};
	const keys = options.meterKeys ?? Object.keys(planCredits);
	const unlimitedMeters = keys.filter(
		(key) => planCredits[key] === "unlimited",
	);
	const state: PlanCreditsState = {
		planId,
		unlimitedMeters,
		managedBySubscription: false,
		granted: [],
	};
	if (!paymentsConfig.creditsEnabled) return state;

	const numeric = keys.flatMap((key) => {
		const grant = planCredits[key];
		return typeof grant === "number" && grant > 0 && getMeter(key)
			? [{ key, grant }]
			: [];
	});
	if (numeric.length === 0) return state;

	// A plan subscription (incl. trial) gets its credits from the provider
	// sync — activation grant and renewal reset with the provider's period.
	if ((await getPlanSubscription(owner)) !== null) {
		state.managedBySubscription = true;
		return state;
	}

	const now = options.now ?? new Date();
	for (const { key, grant } of numeric) {
		const granted = await ensurePlanRecurringCreditsTx({
			...ownerParams(owner),
			meterKey: key,
			amount: grant,
			periodEnd: planPeriodEnd(key, now),
			now,
		});
		if (granted) state.granted.push(key);
	}
	if (state.granted.length > 0) {
		log.info("granted plan credits", {
			planId,
			meters: state.granted,
			scope: "organizationId" in owner ? "organization" : "user",
		});
	}
	return state;
}

/**
 * The one helper every meter consumer calls before `consumeCredits` /
 * `checkCredits`: grants a due plan period and tells whether the meter is
 * unlimited for this owner (pass that on as `unlimited` to consume).
 */
export async function ensureCreditsBeforeConsume(
	owner: PlanCreditsOwner,
	meterKey: string,
): Promise<{ unlimited: boolean; planId: PlanId }> {
	const state = await ensurePlanCredits(owner, { meterKeys: [meterKey] });
	return {
		unlimited: state.unlimitedMeters.includes(meterKey),
		planId: state.planId,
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
