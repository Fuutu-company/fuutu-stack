import {
	fixturePlanId,
	fixtureTier,
	planCatalogFixture,
} from "@fuutu/test-utils";
import { describe, expect, it } from "vitest";
import type {
	CreditTopupPackage,
	FeatureEntry,
	LimitValue,
	Plan,
	PlanId,
	PlanTier,
} from "../config";

/**
 * The `satisfies` checks fail `check-types` when the fixture drifts from the
 * catalog types. Tier names and limit keys are app-owned, so they're checked
 * loosely (otherwise an app change would break the kit suites).
 */
type FixturePlan = Omit<Plan, "tier"> & { tier?: string };
type FixtureFeature = Omit<FeatureEntry, "tier" | "limitKey"> & {
	tier: string;
	limitKey?: string;
};

const typed = {
	PLANS: planCatalogFixture.PLANS satisfies Record<string, FixturePlan>,
	LIMITS: planCatalogFixture.LIMITS satisfies Record<
		string,
		Record<string, LimitValue>
	>,
	CREDITS: planCatalogFixture.CREDITS satisfies Record<
		string,
		Record<string, LimitValue>
	>,
	CREDIT_TOPUPS:
		planCatalogFixture.CREDIT_TOPUPS satisfies readonly CreditTopupPackage[],
	FEATURE_CATALOG: planCatalogFixture.FEATURE_CATALOG satisfies Record<
		string,
		Record<string, FixtureFeature>
	>,
	TIER_ORDER: planCatalogFixture.TIER_ORDER satisfies readonly string[],
};

describe("planCatalogFixture", () => {
	it("covers every fixture plan in LIMITS and CREDITS", () => {
		const ids = Object.keys(typed.PLANS);
		expect(ids).toEqual(["free", "pro", "enterprise"]);
		expect(Object.keys(typed.LIMITS)).toEqual(ids);
		expect(Object.keys(typed.CREDITS)).toEqual(ids);
		expect(planCatalogFixture.PLAN_IDS).toEqual(ids);
	});

	it("declares every plan tier in its TIER_ORDER", () => {
		for (const plan of Object.values(typed.PLANS)) {
			expect(typed.TIER_ORDER).toContain(plan.tier);
		}
	});
});

describe("fixtureTier()", () => {
	it("returns the fixture tier, typed as the catalog's PlanTier", () => {
		const tier: PlanTier = fixtureTier("pro");
		expect(tier).toBe("pro");
		expect(fixtureTier("enterprise")).toBe("enterprise");
	});

	it("only accepts tiers of the fixture catalog", () => {
		// @ts-expect-error — not a planCatalogFixture tier
		expect(fixtureTier("starter")).toBe("starter");
	});
});

describe("fixturePlanId()", () => {
	it("returns the fixture id, typed as the catalog's PlanId", () => {
		// Assignable to the app's PlanId whatever its union.
		const id: PlanId = fixturePlanId("pro");
		expect(id).toBe("pro");
		expect(fixturePlanId("enterprise")).toBe("enterprise");
	});

	it("only accepts ids of the fixture catalog", () => {
		// @ts-expect-error — not a planCatalogFixture plan id
		expect(fixturePlanId("starter")).toBe("starter");
	});
});
