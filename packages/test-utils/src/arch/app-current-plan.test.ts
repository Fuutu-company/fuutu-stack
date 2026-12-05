import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The plan the SaaS billing pages show as current
 * (`apps/saas/src/modules/app/payments/current-plan.ts`). Regression (QA
 * B06): a plan support assigned by hand showed as "No active subscription
 * · Free" with "Upgrade to Pro" — the pages read only the provider
 * subscription. The entitlement's plan (`payments.subscription.plan`)
 * decides; the provider subscription only adds its billing interval.
 */

const CURRENT_PLAN = join(
	import.meta.dirname,
	"../../../../apps/saas/src/modules/app/payments/current-plan.ts",
);

type Subscription = {
	planId: string | null;
	interval: "month" | "year" | null;
	productId: string | null;
};
type CurrentPlan = {
	currentPlanOf: (input: {
		entitlementPlanId: string | null | undefined;
		subscription: Subscription | null;
		priceIds: Partial<Record<string, { monthly?: string; yearly?: string }>>;
		freePlanId: string | undefined;
	}) => { planId: string | undefined; interval: "month" | "year" };
};

const { currentPlanOf } = (await import(
	/* @vite-ignore */ CURRENT_PLAN
)) as CurrentPlan;

const priceIds = { pro: { monthly: "price_pro_m", yearly: "price_pro_y" } };

describe("currentPlanOf", () => {
	it("a manual plan without a provider subscription is the current plan, not free", () => {
		expect(
			currentPlanOf({
				entitlementPlanId: "pro",
				subscription: null,
				priceIds,
				freePlanId: "free",
			}).planId,
		).toBe("pro");
	});

	it("a higher plan held beside the subscription wins (the entitlement's display plan)", () => {
		expect(
			currentPlanOf({
				entitlementPlanId: "enterprise",
				subscription: { planId: "pro", interval: "year", productId: null },
				priceIds,
				freePlanId: "free",
			}),
		).toEqual({ planId: "enterprise", interval: "month" });
	});

	it("the provider subscription's plan keeps its billing interval", () => {
		expect(
			currentPlanOf({
				entitlementPlanId: "pro",
				subscription: { planId: "pro", interval: "year", productId: null },
				priceIds,
				freePlanId: "free",
			}),
		).toEqual({ planId: "pro", interval: "year" });
	});

	it("before the entitlement loads, the subscription's product resolves the plan", () => {
		expect(
			currentPlanOf({
				entitlementPlanId: undefined,
				subscription: {
					planId: null,
					interval: null,
					productId: "price_pro_y",
				},
				priceIds,
				freePlanId: "free",
			}),
		).toEqual({ planId: "pro", interval: "year" });
	});

	it("nothing held: the free plan", () => {
		expect(
			currentPlanOf({
				entitlementPlanId: undefined,
				subscription: null,
				priceIds,
				freePlanId: "free",
			}),
		).toEqual({ planId: "free", interval: "month" });
	});
});
