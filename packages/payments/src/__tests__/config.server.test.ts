import { fixturePlanId } from "@fuutu/test-utils";
import { describe, expect, it, vi } from "vitest";

// Kit tests run on a fixed plan catalog (@fuutu/test-utils), not the app's PLANS.
vi.mock("../config", async (importOriginal) => ({
	...(await importOriginal<typeof import("../config")>()),
	...(await import("@fuutu/test-utils")).planCatalogFixture,
}));

// Only SOME top-up price ids are set, to exercise the missing-key fallback.
vi.mock("@fuutu/env/saas", () => ({
	env: {
		PAYMENTS_PRO_PRICE_ID: "price-pro-monthly",
		PAYMENTS_PRO_YEARLY_PRICE_ID: "price-pro-yearly",
		CREDITS_AI_TOKENS_100K_PRICE_ID: "price-100k",
		NODE_ENV: "test",
	},
}));

const {
	getPlanIdForProductId,
	getCreditTopupPriceId,
	getPlanPriceId,
	getPlanPriceIds,
} = await import("../config.server");

describe("getPlanIdForProductId()", () => {
	it("maps the monthly price ID to its plan", () => {
		expect(getPlanIdForProductId("price-pro-monthly")).toBe("pro");
	});

	it("maps the yearly price ID to the same plan", () => {
		expect(getPlanIdForProductId("price-pro-yearly")).toBe("pro");
	});

	it("returns undefined for an unknown product ID", () => {
		expect(getPlanIdForProductId("prod_unknown")).toBeUndefined();
	});
});

describe("getPlanPriceId()", () => {
	it("returns the monthly price ID for the pro plan", () => {
		expect(getPlanPriceId(fixturePlanId("pro"), "month")).toBe(
			"price-pro-monthly",
		);
	});

	it("returns the yearly price ID for the pro plan", () => {
		expect(getPlanPriceId(fixturePlanId("pro"), "year")).toBe(
			"price-pro-yearly",
		);
	});

	it("returns undefined for a plan without a price mapping", () => {
		// Fails closed: never another plan's price.
		expect(getPlanPriceId(fixturePlanId("free"), "month")).toBeUndefined();
		expect(
			getPlanPriceId(fixturePlanId("enterprise"), "month"),
		).toBeUndefined();
	});
});

describe("getPlanPriceIds()", () => {
	it("maps every plan with configured price IDs to monthly/yearly", () => {
		expect(getPlanPriceIds()).toEqual({
			pro: { monthly: "price-pro-monthly", yearly: "price-pro-yearly" },
		});
	});
});

describe("getCreditTopupPriceId()", () => {
	it("returns the env-backed price ID for a configured package", () => {
		expect(getCreditTopupPriceId("ai_tokens_100k")).toBe("price-100k");
	});

	it("returns undefined when the package's env var is not set", () => {
		expect(getCreditTopupPriceId("ai_tokens_500k")).toBeUndefined();
	});

	it("returns undefined for an unknown top-up id", () => {
		expect(getCreditTopupPriceId("not_a_topup")).toBeUndefined();
	});
});
