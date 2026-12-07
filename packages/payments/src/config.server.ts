// Server-only (imports `@fuutu/env/saas`) — never import from a client component.
import { env } from "@fuutu/env/saas";
import {
	CREDIT_TOPUPS,
	type CreditTopupPackage,
	PLAN_IDS,
	PLANS,
	type Plan,
	type PlanId,
} from "./config";

// Widened view: the `as const` catalog only carries the keys each plan declares.
const plans: Record<PlanId, Plan> = PLANS;

const isEnvKey = (key: string): key is keyof typeof env => key in env;

/** The plan a provider product/price id belongs to (ids come from `PLANS[].priceIdEnvVars` env vars). */
export function getPlanIdForProductId(productId: string): PlanId | undefined {
	return getPlanForProductId(productId)?.planId;
}

/** Plan and interval of a product id, incl. no-trial products. */
export function getPlanForProductId(
	productId: string,
): { planId: PlanId; interval: "month" | "year" } | undefined {
	for (const planId of PLAN_IDS) {
		const { priceIdEnvVars, noTrialPriceIdEnvVars } = plans[planId];
		for (const vars of [priceIdEnvVars, noTrialPriceIdEnvVars]) {
			for (const interval of ["month", "year"] as const) {
				const key = vars?.[interval];
				if (key && isEnvKey(key) && env[key] === productId) {
					return { planId, interval };
				}
			}
		}
	}
	return undefined;
}

function envValue(key: string | undefined): string | undefined {
	if (!key || !isEnvKey(key)) return undefined;
	const value = env[key];
	return typeof value === "string" && value ? value : undefined;
}

/** The plan's no-trial product for `interval`, if configured. */
export function getPlanNoTrialPriceId(
	planId: PlanId,
	interval: "month" | "year",
): string | undefined {
	return envValue(plans[planId].noTrialPriceIdEnvVars?.[interval]);
}

/**
 * Provider price id for a plan and interval; undefined when unmapped (callers
 * fail closed). `{ trial: false }` prefers the no-trial product.
 */
export function getPlanPriceId(
	planId: PlanId,
	interval: "month" | "year",
	opts?: { trial?: boolean },
): string | undefined {
	if (opts?.trial === false) {
		const noTrial = getPlanNoTrialPriceId(planId, interval);
		if (noTrial) return noTrial;
	}
	const key = plans[planId].priceIdEnvVars?.[interval];
	if (!key || !isEnvKey(key)) return undefined;
	const value = env[key];
	return typeof value === "string" ? value : undefined;
}

export type PlanPriceIds = { monthly?: string; yearly?: string };

/** Price ids of every plan with at least one configured id, for billing pages. */
export function getPlanPriceIds(): Partial<Record<PlanId, PlanPriceIds>> {
	const result: Partial<Record<PlanId, PlanPriceIds>> = {};
	for (const planId of PLAN_IDS) {
		const monthly = getPlanPriceId(planId, "month");
		const yearly = getPlanPriceId(planId, "year");
		if (monthly || yearly) result[planId] = { monthly, yearly };
	}
	return result;
}

/** Price ids of `one_time` plans (add-ons excluded); an active purchase grants the plan for life. */
export function getOneTimePlanPriceIds(): string[] {
	const ids: string[] = [];
	for (const planId of PLAN_IDS) {
		const plan = plans[planId];
		// An add-on never stands for a plan, not even for life.
		if (plan.billingType !== "one_time" || plan.addonOf) continue;
		for (const key of Object.values(plan.priceIdEnvVars ?? {})) {
			if (!isEnvKey(key)) continue;
			const value = env[key];
			if (typeof value === "string" && value) ids.push(value);
		}
	}
	return ids;
}

/** Provider price id of a credit top-up package (`CREDIT_TOPUPS[].priceIdEnvVar`). */
export function getCreditTopupPriceId(topupId: string): string | undefined {
	const topup = CREDIT_TOPUPS.find((t) => t.id === topupId);
	if (!topup) return undefined;

	const key: string = topup.priceIdEnvVar;
	if (!isEnvKey(key)) return undefined;
	const value = env[key];
	return typeof value === "string" ? value : undefined;
}

export type { CreditTopupPackage, PlanId };
