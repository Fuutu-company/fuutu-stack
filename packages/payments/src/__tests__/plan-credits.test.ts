import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	ensurePlanRecurringCreditsTx: vi.fn(),
	getCreditBalanceSummary: vi.fn(),
	getPlanSubscription: vi.fn(),
	getUserEntitlement: vi.fn(),
	getOrgEntitlement: vi.fn(),
}));

vi.mock("@fuutu/db", () => ({
	ensurePlanRecurringCreditsTx: mocks.ensurePlanRecurringCreditsTx,
}));
vi.mock("@fuutu/credits", () => ({
	getCreditBalanceSummary: mocks.getCreditBalanceSummary,
}));
vi.mock("../billing-policy", () => ({
	getPlanSubscription: mocks.getPlanSubscription,
}));
vi.mock("../entitlements", () => ({
	getUserEntitlement: mocks.getUserEntitlement,
	getOrgEntitlement: mocks.getOrgEntitlement,
}));
vi.mock("@fuutu/logs", () => ({
	createLogger: () => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
	}),
}));

import { CREDITS, type LimitValue, paymentsConfig } from "../config";
import {
	ensureCreditsBeforeConsume,
	ensurePlanCredits,
	getPlanCreditBalanceSummary,
	planPeriodEnd,
} from "../plan-credits";

const NOW = new Date("2026-12-04T10:00:00Z");
const kitCredits = structuredClone(CREDITS);
const kitCreditsEnabled = paymentsConfig.creditsEnabled;

/** A test plan grant table on the `free` plan, independent of the app's CREDITS. */
function setFreeCredits(grants: Record<string, LimitValue>) {
	CREDITS.free = grants;
}

beforeEach(() => {
	vi.clearAllMocks();
	paymentsConfig.creditsEnabled = true;
	setFreeCredits({ ai_tokens: 10_000, api_calls: 1_000, documents: 0 });
	mocks.getUserEntitlement.mockResolvedValue({ planId: "free" });
	mocks.getOrgEntitlement.mockResolvedValue({ planId: "free" });
	mocks.getPlanSubscription.mockResolvedValue(null);
	mocks.ensurePlanRecurringCreditsTx.mockResolvedValue(true);
});

afterEach(() => {
	CREDITS.free = kitCredits.free;
	paymentsConfig.creditsEnabled = kitCreditsEnabled;
});

describe("ensurePlanCredits", () => {
	it("grants every numeric plan meter to a free user on a rolling one-month period", async () => {
		const state = await ensurePlanCredits({ userId: "u-1" }, { now: NOW });

		expect(mocks.getUserEntitlement).toHaveBeenCalledWith("u-1");
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(2);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith({
			userId: "u-1",
			meterKey: "ai_tokens",
			amount: 10_000,
			periodEnd: new Date("2027-01-04T10:00:00Z"),
			now: NOW,
		});
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ meterKey: "api_calls", amount: 1_000 }),
		);
		expect(state).toEqual({
			planId: "free",
			unlimitedMeters: [],
			managedBySubscription: false,
			granted: ["ai_tokens", "api_calls"],
		});
	});

	it("grants to the organization for an org owner, resolved by the org's plan", async () => {
		await ensurePlanCredits(
			{ organizationId: "org-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.getOrgEntitlement).toHaveBeenCalledWith("org-1");
		expect(mocks.getUserEntitlement).not.toHaveBeenCalled();
		expect(mocks.getPlanSubscription).toHaveBeenCalledWith({
			organizationId: "org-1",
		});
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(1);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ organizationId: "org-1", amount: 10_000 }),
		);
		expect(
			mocks.ensurePlanRecurringCreditsTx.mock.calls[0]?.[0],
		).not.toHaveProperty("userId");
	});

	it("leaves a plan subscription to the provider sync (paid plan unchanged)", async () => {
		mocks.getPlanSubscription.mockResolvedValue({ id: "sub-1" });
		const state = await ensurePlanCredits({ userId: "u-1" });
		expect(state.managedBySubscription).toBe(true);
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
	});

	it("reports unlimited meters and never grants them", async () => {
		setFreeCredits({ ai_tokens: "unlimited", api_calls: 1_000 });
		const state = await ensurePlanCredits({ userId: "u-1" });
		expect(state.unlimitedMeters).toEqual(["ai_tokens"]);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(1);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ meterKey: "api_calls" }),
		);
	});

	it("skips meters unknown to the meter catalog and plans without numeric grants", async () => {
		setFreeCredits({ not_a_meter: 5, ai_tokens: 0 });
		await ensurePlanCredits({ userId: "u-1" });
		expect(mocks.getPlanSubscription).not.toHaveBeenCalled();
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
	});

	it("grants nothing when credits are disabled", async () => {
		paymentsConfig.creditsEnabled = false;
		await ensurePlanCredits({ userId: "u-1" });
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
	});

	it("reports no grant when the period is already granted (idempotent)", async () => {
		mocks.ensurePlanRecurringCreditsTx.mockResolvedValue(false);
		const state = await ensurePlanCredits({ userId: "u-1" });
		expect(state.granted).toEqual([]);
	});
});

describe("ensureCreditsBeforeConsume", () => {
	it("works on the consumed meter only and tells whether it is unlimited", async () => {
		expect(
			await ensureCreditsBeforeConsume({ userId: "u-1" }, "ai_tokens"),
		).toEqual({ unlimited: false, planId: "free" });
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(1);

		setFreeCredits({ ai_tokens: "unlimited" });
		expect(
			await ensureCreditsBeforeConsume({ userId: "u-1" }, "ai_tokens"),
		).toEqual({ unlimited: true, planId: "free" });
	});
});

describe("getPlanCreditBalanceSummary", () => {
	it("grants before reading and marks unlimited meters", async () => {
		setFreeCredits({ ai_tokens: 10_000, documents: "unlimited" });
		mocks.getCreditBalanceSummary.mockResolvedValue([
			{ meterKey: "ai_tokens", total: 10_000 },
			{ meterKey: "documents", total: 0 },
		]);
		const summary = await getPlanCreditBalanceSummary({
			organizationId: "org-1",
		});
		expect(mocks.getCreditBalanceSummary).toHaveBeenCalledWith({
			organizationId: "org-1",
		});
		expect(
			mocks.ensurePlanRecurringCreditsTx.mock.invocationCallOrder[0],
		).toBeLessThan(
			mocks.getCreditBalanceSummary.mock.invocationCallOrder[0] ?? 0,
		);
		expect(summary).toEqual([
			{ meterKey: "ai_tokens", total: 10_000, unlimited: false },
			{ meterKey: "documents", total: 0, unlimited: true },
		]);
	});
});

describe("planPeriodEnd", () => {
	it("rolls one calendar month for a monthly meter", () => {
		expect(planPeriodEnd("ai_tokens", NOW)).toEqual(
			new Date("2027-01-04T10:00:00Z"),
		);
	});
});
