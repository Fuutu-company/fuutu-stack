import { planCatalogFixture } from "@fuutu/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

// Kit tests run on a fixed plan catalog (@fuutu/test-utils), not the
// app's PLANS.
vi.mock("../config", async (importOriginal) => ({
	...(await importOriginal<typeof import("../config")>()),
	...(await import("@fuutu/test-utils")).planCatalogFixture,
}));

const config = {
	...(await import("../config")),
	...(await import("../plans")),
};
const { buildPricingTiers } = await import("../plans");

type MutablePlan = { audience?: unknown };
const pro = planCatalogFixture.PLANS.pro as unknown as MutablePlan;
const free = planCatalogFixture.PLANS.free as unknown as MutablePlan;
const originalAttached = config.paymentsConfig.billingAttachedTo;

const t = (id: string) => ({
	name: id,
	description: "",
	featureLabels: {},
	ctaLabel: "",
});

afterEach(() => {
	delete pro.audience;
	delete free.audience;
	config.paymentsConfig.billingAttachedTo = originalAttached;
});

describe("getPlanAudience defaults", () => {
	it("a paid plan is purchasable by the billing owner kind only", () => {
		config.paymentsConfig.billingAttachedTo = "organization";
		expect(config.getPlanAudience("pro")).toEqual({
			purchase: ["organization"],
			assign: ["user", "organization"],
		});
		expect(config.isPlanPurchasableBy("pro", "organization")).toBe(true);
		expect(config.isPlanPurchasableBy("pro", "user")).toBe(false);
	});

	it("user billing: a paid plan is purchasable by users only", () => {
		config.paymentsConfig.billingAttachedTo = "user";
		expect(config.isPlanPurchasableBy("pro", "user")).toBe(true);
		expect(config.isPlanPurchasableBy("pro", "organization")).toBe(false);
	});

	it("free and custom plans are never purchasable but always listed", () => {
		expect(config.getPlanAudience("free").purchase).toEqual([]);
		expect(config.getPlanAudience("enterprise").purchase).toEqual([]);
		expect(config.isPlanListedFor("free", "organization")).toBe(true);
		expect(config.isPlanListedFor("enterprise", "user")).toBe(true);
	});

	it("every plan is assignable to both owner kinds by default", () => {
		expect(config.isPlanAssignableTo("pro", "user")).toBe(true);
		expect(config.isPlanAssignableTo("pro", "organization")).toBe(true);
	});
});

describe("configured audience", () => {
	it("an assign-only plan (purchase: []) is hidden from pricing", () => {
		pro.audience = { purchase: [] };
		expect(config.isPlanPurchasableBy("pro", "organization")).toBe(false);
		expect(config.isPlanListedFor("pro", "organization")).toBe(false);
		const ids = buildPricingTiers({ audience: "saas", t }).map((x) => x.id);
		expect(ids).not.toContain("pro");
		expect(ids).toContain("free");
	});

	it("a personal plan opened to users under organization billing is listed for users", () => {
		config.paymentsConfig.billingAttachedTo = "organization";
		pro.audience = { purchase: ["user", "organization"] };
		expect(config.isPlanPurchasableBy("pro", "user")).toBe(true);
		const ids = buildPricingTiers({
			audience: "saas",
			t,
			owner: "user",
		}).map((x) => x.id);
		expect(ids).toContain("pro");
	});

	it("assign restricts the owner kinds an admin may assign to", () => {
		pro.audience = { assign: ["organization"] };
		expect(config.isPlanAssignableTo("pro", "organization")).toBe(true);
		expect(config.isPlanAssignableTo("pro", "user")).toBe(false);
	});

	it("pricing for an owner kind that may not buy the paid plan leaves it out", () => {
		config.paymentsConfig.billingAttachedTo = "organization";
		const ids = buildPricingTiers({
			audience: "marketing",
			t,
			owner: "user",
		}).map((x) => x.id);
		expect(ids).toEqual(["free", "enterprise"]);
	});
});
