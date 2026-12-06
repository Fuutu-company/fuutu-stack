import { describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/db", () => ({}));
vi.mock("@fuutu/webhooks", () => ({ dispatchEvent: vi.fn() }));

const { withPlanId } = await import("../modules/admin/organizations/shared");

describe("admin withPlanId", () => {
	// Regression: the admin detail pages showed a manual plan as "Other".
	it("resolves a plan support assigned by hand from its price id", () => {
		expect(
			withPlanId({ provider: "manual", priceId: "manual:pro", productId: null })
				.planId,
		).toBe("pro");
	});

	it("never reads a provider price that looks manual as a manual plan", () => {
		expect(
			withPlanId({ provider: "creem", priceId: "manual:pro", productId: null })
				.planId,
		).toBeNull();
	});

	it("an unknown manual plan resolves to null", () => {
		expect(
			withPlanId({
				provider: "manual",
				priceId: "manual:gold",
				productId: null,
			}).planId,
		).toBeNull();
	});
});
