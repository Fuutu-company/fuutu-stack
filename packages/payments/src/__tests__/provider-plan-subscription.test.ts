import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../config", async (importOriginal) => ({
	...(await importOriginal<typeof import("../config")>()),
	...(await import("@fuutu/test-utils")).planCatalogFixture,
}));

vi.mock("@fuutu/env/saas", () => ({
	env: { NODE_ENV: "test", PAYMENTS_PRO_PRICE_ID: "price_pro" },
}));

const mockNewestForOrg = vi.fn();
const mockAllForOwner = vi.fn();
vi.mock("@fuutu/db", () => ({
	getActiveSubscriptionForOrganization: mockNewestForOrg,
	getActiveSubscriptionForUser: vi.fn(),
	getActiveSubscriptionsForOwner: mockAllForOwner,
}));

const { getProviderPlanSubscription } = await import("../billing-policy");

const owner = { organizationId: "org-1" };
const manual = {
	id: "m",
	provider: "manual",
	priceId: "manual:pro",
	productId: null,
};
const creem = {
	id: "c",
	provider: "creem",
	priceId: "price_pro",
	productId: "price_pro",
};

describe("getProviderPlanSubscription", () => {
	beforeEach(() => {
		mockNewestForOrg.mockReset();
		mockAllForOwner.mockReset();
	});

	it("returns the provider subscription as is", async () => {
		mockNewestForOrg.mockResolvedValue(creem);
		expect(await getProviderPlanSubscription(owner)).toBe(creem);
		expect(mockAllForOwner).not.toHaveBeenCalled();
	});

	// Regression: the customer billing page showed a plan support assigned
	// by hand as a provider subscription, with cancel and change buttons.
	it("skips a manual plan and falls back to the provider subscription", async () => {
		mockNewestForOrg.mockResolvedValue(manual);
		mockAllForOwner.mockResolvedValue([manual, creem]);
		expect(await getProviderPlanSubscription(owner)).toBe(creem);
	});

	it("returns null when the manual plan is the only plan", async () => {
		mockNewestForOrg.mockResolvedValue(manual);
		mockAllForOwner.mockResolvedValue([manual]);
		expect(await getProviderPlanSubscription(owner)).toBeNull();
	});
});
