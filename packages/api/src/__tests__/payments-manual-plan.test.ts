import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * payments.subscription.manual / .active — a plan support assigned by
 * hand has its own read route; `active` stays the provider subscription
 * the customer manages (portal, cancel, plan change).
 */

const mocks = vi.hoisted(() => ({
	listManualPlans: vi.fn(),
	getProviderPlanSubscription: vi.fn(),
}));

vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	listManualPlans: mocks.listManualPlans,
	getProviderPlanSubscription: mocks.getProviderPlanSubscription,
}));
vi.mock("@fuutu/db", () => ({}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: vi.fn() } },
}));

const { paymentsConfig } = await import("@fuutu/payments/config");
const { subscriptionsRouter } = await import(
	"../modules/payments/subscriptions/router"
);

const context = makeSession<Context>(makeUser());
const kitManual = structuredClone(paymentsConfig.manualBilling);

const manualPlan = (extra: Record<string, unknown> = {}) => ({
	purchaseId: "pur-1",
	owner: { userId: "user-1" },
	planId: "pro",
	status: "SCHEDULED_CANCEL",
	endsAt: new Date("2027-03-01T00:00:00Z"),
	active: true,
	createdAt: new Date("2026-12-01T00:00:00Z"),
	metadata: {
		assignedById: "admin-1",
		reason: "Partner contract #42",
		customerNote: "Thanks for the feedback",
	},
	...extra,
});

beforeEach(() => {
	vi.clearAllMocks();
	paymentsConfig.manualBilling = { ...kitManual, enabled: true };
	mocks.listManualPlans.mockResolvedValue([manualPlan()]);
});
afterEach(() => {
	paymentsConfig.manualBilling = kitManual;
});

describe("payments.subscription.manual", () => {
	it("returns plan, end and the customer note — never the internal reason or admin", async () => {
		const result = await call(subscriptionsRouter.manual, {}, { context });
		expect(result).toEqual({
			planId: "pro",
			endsAt: "2027-03-01T00:00:00.000Z",
			customerNote: "Thanks for the feedback",
		});
		expect(mocks.listManualPlans).toHaveBeenCalledWith({ userId: "user-1" });
	});

	it("an unlimited plan has no end", async () => {
		mocks.listManualPlans.mockResolvedValue([
			manualPlan({ endsAt: null, status: "ACTIVE" }),
		]);
		const result = await call(subscriptionsRouter.manual, {}, { context });
		expect(result?.endsAt).toBeNull();
	});

	it("null without an active manual plan", async () => {
		mocks.listManualPlans.mockResolvedValue([manualPlan({ active: false })]);
		expect(await call(subscriptionsRouter.manual, {}, { context })).toBeNull();
	});

	it("null while manual billing is off (the default), without reading plans", async () => {
		paymentsConfig.manualBilling = { ...kitManual };
		expect(await call(subscriptionsRouter.manual, {}, { context })).toBeNull();
		expect(mocks.listManualPlans).not.toHaveBeenCalled();
	});
});

describe("payments.subscription.active", () => {
	// Regression: a manual plan showed up as the provider subscription with
	// cancel and change buttons on the customer's billing page.
	it("reads the provider plan subscription, never a manual one", async () => {
		mocks.getProviderPlanSubscription.mockResolvedValue(null);
		expect(await call(subscriptionsRouter.active, {}, { context })).toBeNull();
		expect(mocks.getProviderPlanSubscription).toHaveBeenCalledWith({
			userId: "user-1",
		});
	});
});
