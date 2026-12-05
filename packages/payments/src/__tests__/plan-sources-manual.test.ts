import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/env/saas", () => ({ env: { NODE_ENV: "test" } }));
vi.mock("@fuutu/db", () => ({}));

const { paymentsConfig } = await import("../config");
const { isInactiveManualPurchase, toSubscriptionSource } = await import(
	"../plan-sources"
);

const kit = paymentsConfig.manualBilling;
const manual = {
	id: "m-1",
	provider: "manual",
	status: "ACTIVE",
	productId: null,
	priceId: "manual:pro",
	currentPeriodEnd: null,
	quantity: 1,
};

afterEach(() => {
	paymentsConfig.manualBilling = kit;
});

describe("manual plans and the module switch", () => {
	it("off (default): a manual row is no plan source", () => {
		expect(isInactiveManualPurchase(manual)).toBe(true);
		expect(toSubscriptionSource(manual)).toBeNull();
	});

	it("on: the same row is a manual source of its plan", () => {
		paymentsConfig.manualBilling = { ...kit, enabled: true };
		expect(isInactiveManualPurchase(manual)).toBe(false);
		expect(toSubscriptionSource(manual)).toMatchObject({
			kind: "manual",
			planId: "pro",
		});
	});

	it("provider rows are never affected", () => {
		expect(isInactiveManualPurchase({ provider: "creem" })).toBe(false);
	});
});
