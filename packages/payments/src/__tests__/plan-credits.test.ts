import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	takeOverPlanGrantTx: vi.fn(async () => false),
	ensurePlanRecurringCreditsTx: vi.fn(),
	getCreditManagingSubscriptionsForOwner: vi.fn(),
	getOrganizationOwnerUserId: vi.fn(),
	getCreditBalance: vi.fn(),
	getCreditBalanceSummary: vi.fn(),
	grantRecurringCredits: vi.fn(),
	getPlanSubscription: vi.fn(),
	getUserEntitlement: vi.fn(),
	getOrgEntitlement: vi.fn(),
	countOrganizationMembers: vi.fn(),
	raiseRecurringGrantTx: vi.fn(),
}));

vi.mock("@fuutu/db", () => ({
	ensurePlanRecurringCreditsTx: mocks.ensurePlanRecurringCreditsTx,
	getCreditManagingSubscriptionsForOwner:
		mocks.getCreditManagingSubscriptionsForOwner,
	getOrganizationOwnerUserId: mocks.getOrganizationOwnerUserId,
	getCreditBalance: mocks.getCreditBalance,
	countOrganizationMembers: mocks.countOrganizationMembers,
	raiseRecurringGrantTx: mocks.raiseRecurringGrantTx,
	takeOverPlanGrantTx: mocks.takeOverPlanGrantTx,
}));
vi.mock("@fuutu/credits", () => ({
	getCreditBalanceSummary: mocks.getCreditBalanceSummary,
	grantRecurringCredits: mocks.grantRecurringCredits,
}));
vi.mock("../billing-policy", () => ({
	getPlanSubscription: mocks.getPlanSubscription,
	// Test purchases carry their plan id directly.
	planIdOfPurchase: (p: { planId?: string }) => p.planId ?? null,
	isAddonPlan: (planId: string | null) => planId === "seats_addon",
}));
// Env-backed product mapping is not needed: purchases carry planId above.
vi.mock("../config.server", () => ({
	getOneTimePlanPriceIds: () => [],
	getPlanIdForProductId: () => undefined,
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

import { getMeter } from "@fuutu/credits/meters";
import {
	CREDITS,
	type CreditGrant,
	LIMITS,
	PLANS,
	paymentsConfig,
} from "../config";
import {
	ensureCreditsBeforeConsume,
	ensurePlanCredits,
	getPlanCreditBalanceSummary,
	planPeriodEnd,
} from "../plan-credits";

const DAY = 86_400_000;
const NOW = new Date("2026-12-04T10:00:00Z");
const kitCredits = structuredClone(CREDITS);
const kitCreditsEnabled = paymentsConfig.creditsEnabled;

/** A test grant table on the `free` plan, independent of the app's CREDITS. */
function setFreeCredits(grants: Record<string, CreditGrant>) {
	CREDITS.free = grants;
}

/** A provider subscription row (only the fields the code reads). */
const sub = (status: string, extra: Record<string, unknown> = {}) => ({
	id: "sub-1",
	status,
	planId: "pro",
	productId: "prod-pro",
	priceId: "price-pro",
	currentPeriodEnd: null,
	...extra,
});

beforeEach(() => {
	vi.clearAllMocks();
	// No running plan grant to take over unless a test says so.
	mocks.takeOverPlanGrantTx.mockReset().mockResolvedValue(false);
	paymentsConfig.creditsEnabled = true;
	setFreeCredits({ ai_tokens: 10_000, api_calls: 1_000, documents: 0 });
	// The paid plan's grant, too — tests never read the app's CREDITS
	// (an app may meter nothing on it).
	CREDITS.pro = { ai_tokens: 500_000 };
	mocks.getUserEntitlement.mockResolvedValue({ planId: "free" });
	mocks.getOrgEntitlement.mockResolvedValue({ planId: "free" });
	mocks.getPlanSubscription.mockResolvedValue(null);
	mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([]);
	mocks.getOrganizationOwnerUserId.mockResolvedValue("owner-1");
	mocks.ensurePlanRecurringCreditsTx.mockResolvedValue("granted");
});

afterEach(() => {
	CREDITS.free = kitCredits.free;
	CREDITS.pro = kitCredits.pro;
	paymentsConfig.creditsEnabled = kitCreditsEnabled;
});

describe("ensurePlanCredits — free owners", () => {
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
			metadata: { planId: "free" },
		});
		expect(state).toEqual({
			planId: "free",
			memberShares: {},
			unlimitedMeters: [],
			managedBySubscription: false,
			overageEligible: false,
			granted: ["ai_tokens", "api_calls"],
			capped: [],
		});
	});

	it("caps a free organization's grant by its creator's organization limit", async () => {
		await ensurePlanCredits(
			{ organizationId: "org-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.getOrgEntitlement).toHaveBeenCalledWith("org-1");
		const call = mocks.ensurePlanRecurringCreditsTx.mock.calls[0]?.[0];
		expect(call).toMatchObject({
			organizationId: "org-1",
			amount: 10_000,
			orgGrantCap: { since: new Date("2026-11-04T10:00:00Z") },
		});
		expect(call).not.toHaveProperty("userId");
		// The creator is resolved on demand (only when a grant is due).
		expect(await call.orgGrantCap.resolve()).toEqual({
			creatorUserId: "owner-1",
			cap: LIMITS.free.organizations,
		});
		expect(mocks.getOrganizationOwnerUserId).toHaveBeenCalledWith("org-1");
		expect(mocks.getUserEntitlement).toHaveBeenCalledWith("owner-1");
	});

	// Regression: every consume of a free organization loaded the org owner
	// and the owner's full entitlement, even when no grant was due.
	it("never looks the creator up when no grant is due", async () => {
		mocks.ensurePlanRecurringCreditsTx.mockResolvedValue("current");
		await ensurePlanCredits({ organizationId: "org-1" });
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalled();
		expect(mocks.getOrganizationOwnerUserId).not.toHaveBeenCalled();
		expect(mocks.getUserEntitlement).not.toHaveBeenCalled();
	});

	it("looks the creator up once per call, however many meters are due", async () => {
		mocks.ensurePlanRecurringCreditsTx.mockImplementation(
			async (params: { orgGrantCap?: { resolve: () => Promise<unknown> } }) => {
				await params.orgGrantCap?.resolve();
				return "granted";
			},
		);
		await ensurePlanCredits({ organizationId: "org-1" });
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(2);
		expect(mocks.getOrganizationOwnerUserId).toHaveBeenCalledTimes(1);
	});

	it("uses the creator's own plan for the cap", async () => {
		mocks.getUserEntitlement.mockResolvedValue({ planId: "pro" });
		await ensurePlanCredits({ organizationId: "org-1" });
		const resolved =
			await mocks.ensurePlanRecurringCreditsTx.mock.calls[0]?.[0].orgGrantCap.resolve();
		expect(resolved.cap).toBe(
			typeof LIMITS.pro.organizations === "number"
				? LIMITS.pro.organizations
				: Number.MAX_SAFE_INTEGER,
		);
	});

	it("reports a capped organization and grants nothing without an owner", async () => {
		mocks.ensurePlanRecurringCreditsTx.mockResolvedValue("capped");
		const capped = await ensurePlanCredits({ organizationId: "org-1" });
		expect(capped.capped).toEqual(["ai_tokens", "api_calls"]);
		expect(capped.granted).toEqual([]);

		vi.clearAllMocks();
		mocks.getOrgEntitlement.mockResolvedValue({ planId: "free" });
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([]);
		mocks.getOrganizationOwnerUserId.mockResolvedValue(null);
		// The db function answers "capped" when the resolver finds no owner.
		mocks.ensurePlanRecurringCreditsTx.mockImplementation(
			async (params: { orgGrantCap?: { resolve: () => Promise<unknown> } }) =>
				(await params.orgGrantCap?.resolve()) === null ? "capped" : "granted",
		);
		const orphan = await ensurePlanCredits({ organizationId: "org-1" });
		expect(orphan.capped).toEqual(["ai_tokens", "api_calls"]);
		expect(orphan.granted).toEqual([]);
	});

	it("does not cap a non-free plan without subscription (e.g. lifetime)", async () => {
		const pro = PLANS.pro as { billingType: string };
		const kitPro = pro.billingType;
		const kitProCredits = CREDITS.pro;
		pro.billingType = "one_time";
		CREDITS.pro = { ai_tokens: 500_000 };
		mocks.getOrgEntitlement.mockResolvedValue({ planId: "pro" });
		try {
			await ensurePlanCredits({ organizationId: "org-1" });
			expect(mocks.getOrganizationOwnerUserId).not.toHaveBeenCalled();
			expect(
				mocks.ensurePlanRecurringCreditsTx.mock.calls[0]?.[0],
			).not.toHaveProperty("orgGrantCap");
		} finally {
			pro.billingType = kitPro;
			CREDITS.pro = kitProCredits;
		}
	});

	it("reports unlimited meters and never grants them", async () => {
		setFreeCredits({ ai_tokens: "unlimited", api_calls: 1_000 });
		const state = await ensurePlanCredits({ userId: "u-1" });
		expect(state.unlimitedMeters).toEqual(["ai_tokens"]);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(1);
	});

	it("grants nothing when credits are disabled", async () => {
		paymentsConfig.creditsEnabled = false;
		await ensurePlanCredits({ userId: "u-1" });
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
	});

	it("reports no grant when the period is already granted (idempotent)", async () => {
		mocks.ensurePlanRecurringCreditsTx.mockResolvedValue("current");
		const state = await ensurePlanCredits({ userId: "u-1" });
		expect(state.granted).toEqual([]);
	});
});

describe("ensurePlanCredits — subscription owners", () => {
	it.each(["ACTIVE", "TRIALING", "PAST_DUE", "PAUSED", "SCHEDULED_CANCEL"])(
		"a %s subscription manages the credits: no free grant",
		async (status) => {
			mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([
				sub(status),
			]);
			const state = await ensurePlanCredits({ userId: "u-1" }, { now: NOW });
			expect(state.managedBySubscription).toBe(true);
			expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
		},
	);

	it("a live subscription of an unknown product still owns the credits (no free grant, overage allowed)", async () => {
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([
			sub("ACTIVE", { planId: undefined }),
		]);
		const state = await ensurePlanCredits({ userId: "u-1" }, { now: NOW });
		expect(state.managedBySubscription).toBe(true);
		expect(state.overageEligible).toBe(true);
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
	});

	it("an add-on subscription alone does not manage plan credits", async () => {
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([
			sub("ACTIVE", { planId: "seats_addon" }),
		]);
		const state = await ensurePlanCredits({ userId: "u-1" });
		expect(state.managedBySubscription).toBe(false);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalled();
	});

	it("no grace: an ended paid balance without a future provider period gets nothing", async () => {
		const ended = sub("ACTIVE", {
			currentPeriodEnd: new Date(NOW.getTime() - 60_000),
		});
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([ended]);
		mocks.getPlanSubscription.mockResolvedValue(ended);
		mocks.getCreditBalance.mockResolvedValue({
			recurringPeriodEnd: new Date(NOW.getTime() - 60_000),
		});
		const state = await ensurePlanCredits({ userId: "u-1" }, { now: NOW });
		expect(state).not.toHaveProperty("recurringGraceMs");
		expect(state.granted).toEqual([]);
		expect(mocks.grantRecurringCredits).not.toHaveBeenCalled();
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
	});

	it("self-heals a missed renewal: grants the subscription's current period", async () => {
		const periodEnd = new Date(NOW.getTime() + 25 * DAY);
		const live = sub("ACTIVE", { currentPeriodEnd: periodEnd });
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([live]);
		mocks.getPlanSubscription.mockResolvedValue(live);
		mocks.getCreditBalance.mockResolvedValue({
			recurringPeriodEnd: new Date(NOW.getTime() - 2 * DAY),
		});
		const state = await ensurePlanCredits(
			{ organizationId: "org-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.grantRecurringCredits).toHaveBeenCalledWith({
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 500_000,
			periodEnd,
		});
		expect(state.granted).toEqual(["ai_tokens"]);
	});

	it("does not self-heal while the balance period still runs, or without a future provider period", async () => {
		const live = sub("ACTIVE", {
			currentPeriodEnd: new Date(NOW.getTime() + 25 * DAY),
		});
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([live]);
		mocks.getPlanSubscription.mockResolvedValue(live);
		mocks.getCreditBalance.mockResolvedValue({
			recurringPeriodEnd: new Date(NOW.getTime() + DAY),
		});
		await ensurePlanCredits({ userId: "u-1" }, { now: NOW });
		expect(mocks.grantRecurringCredits).not.toHaveBeenCalled();

		// PAST_DUE is not access-gating → getPlanSubscription is null.
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([
			sub("PAST_DUE", { currentPeriodEnd: new Date(NOW.getTime() + DAY) }),
		]);
		mocks.getPlanSubscription.mockResolvedValue(null);
		mocks.getCreditBalance.mockResolvedValue({
			recurringPeriodEnd: new Date(NOW.getTime() - DAY),
		});
		await ensurePlanCredits({ userId: "u-1" }, { now: NOW });
		expect(mocks.grantRecurringCredits).not.toHaveBeenCalled();
	});
});

describe("ensurePlanCredits — subscription leads again", () => {
	beforeEach(() => {
		mocks.takeOverPlanGrantTx.mockReset().mockResolvedValue(true);
	});

	// Regression: a running lazy plan grant stayed until its own period
	// ended once a provider subscription led the meter again.
	it("hands a running plan grant over to the leading subscription", async () => {
		const periodEnd = new Date(NOW.getTime() + 25 * DAY);
		const live = sub("ACTIVE", { currentPeriodEnd: periodEnd });
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([live]);
		mocks.getPlanSubscription.mockResolvedValue(live);
		mocks.getCreditBalance.mockResolvedValue({
			recurringPeriodEnd: new Date(NOW.getTime() + 200 * DAY),
		});
		const state = await ensurePlanCredits(
			{ userId: "u-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.takeOverPlanGrantTx).toHaveBeenCalledWith({
			userId: "u-1",
			meterKey: "ai_tokens",
			amount: 500_000,
			periodEnd,
			now: NOW,
		});
		expect(state.granted).toEqual(["ai_tokens"]);
		expect(mocks.grantRecurringCredits).not.toHaveBeenCalled();
	});
});

describe("ensureCreditsBeforeConsume", () => {
	it("works on the consumed meter only and tells whether it is unlimited", async () => {
		expect(
			await ensureCreditsBeforeConsume({ userId: "u-1" }, "ai_tokens"),
		).toEqual({ unlimited: false, planId: "free", overageEligible: false });
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(1);

		setFreeCredits({ ai_tokens: "unlimited" });
		expect(
			(await ensureCreditsBeforeConsume({ userId: "u-1" }, "ai_tokens"))
				.unlimited,
		).toBe(true);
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

	it("reads a live subscription's balance without any grace", async () => {
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([
			sub("ACTIVE"),
		]);
		mocks.getCreditBalanceSummary.mockResolvedValue([]);
		await getPlanCreditBalanceSummary({ userId: "u-1" });
		expect(mocks.getCreditBalanceSummary).toHaveBeenCalledWith({
			userId: "u-1",
		});
	});
});

describe("planPeriodEnd", () => {
	it("rolls one calendar month for a monthly meter", () => {
		expect(planPeriodEnd("ai_tokens", NOW)).toEqual(
			new Date("2027-01-04T10:00:00Z"),
		);
	});
});

describe("ensurePlanCredits — several plans: max per meter, granted once by its leader", () => {
	const kitPro = structuredClone(CREDITS.pro);
	afterEach(() => {
		CREDITS.pro = kitPro;
	});

	const source = (
		kind: string,
		planId: string,
		extra: Record<string, unknown> = {},
	) => ({ kind, planId, tier: planId, ...extra });

	it("a manual (lazy) plan above the free baseline is granted lazily at its amount", async () => {
		CREDITS.pro = { ai_tokens: 500_000 };
		mocks.getUserEntitlement.mockResolvedValue({
			planId: "pro",
			sources: [
				source("manual", "pro", { purchaseId: "p-man", status: "ACTIVE" }),
				source("free", "free"),
			],
		});
		const state = await ensurePlanCredits(
			{ userId: "u-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(1);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({
				meterKey: "ai_tokens",
				amount: 500_000,
				metadata: { planId: "pro" },
			}),
		);
		expect(state.overageEligible).toBe(false);
	});

	it("a meter a provider subscription leads stays with its webhooks (no lazy grant)", async () => {
		CREDITS.pro = { ai_tokens: 500_000 };
		const live = sub("ACTIVE", { id: "p-pro" });
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([live]);
		mocks.getUserEntitlement.mockResolvedValue({
			planId: "pro",
			sources: [
				source("provider", "pro", { purchaseId: "p-pro", status: "ACTIVE" }),
				source("free", "free"),
			],
		});
		const state = await ensurePlanCredits(
			{ userId: "u-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
		expect(state.overageEligible).toBe(true);
	});

	it("the free baseline leads a meter the paid plan grants less of — merged, not the paid plan's value", async () => {
		CREDITS.pro = { ai_tokens: 500_000, api_calls: 100 };
		setFreeCredits({ ai_tokens: 10_000, api_calls: 1_000 });
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([
			sub("ACTIVE", { id: "p-pro" }),
		]);
		mocks.getUserEntitlement.mockResolvedValue({
			planId: "pro",
			sources: [
				source("provider", "pro", { purchaseId: "p-pro", status: "ACTIVE" }),
				source("free", "free"),
			],
		});
		await ensurePlanCredits({ userId: "u-1" }, { now: NOW });
		// ai_tokens: pro leads (webhooks). api_calls: free's 1,000 > pro's 100.
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledTimes(1);
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ meterKey: "api_calls", amount: 1_000 }),
		);
	});

	it("any held plan with an unlimited meter makes it unlimited", async () => {
		CREDITS.pro = { ai_tokens: "unlimited" };
		mocks.getUserEntitlement.mockResolvedValue({
			planId: "pro",
			sources: [source("manual", "pro"), source("free", "free")],
		});
		const state = await ensurePlanCredits(
			{ userId: "u-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(state.unlimitedMeters).toEqual(["ai_tokens"]);
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
	});

	it("a trialing provider plan is not overage-eligible", async () => {
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([
			sub("TRIALING", { id: "p-pro" }),
		]);
		mocks.getUserEntitlement.mockResolvedValue({
			planId: "pro",
			sources: [
				source("provider", "pro", { purchaseId: "p-pro", status: "TRIALING" }),
				source("free", "free"),
			],
		});
		const state = await ensurePlanCredits({ userId: "u-1" }, { now: NOW });
		expect(state.overageEligible).toBe(false);
	});
});

describe("ensurePlanCredits — per-seat grants and member shares", () => {
	const kitPro = structuredClone(CREDITS.pro);
	const aiMeter = getMeter("ai_tokens");
	const kitOrgConfig = aiMeter?.organization;
	afterEach(() => {
		CREDITS.pro = kitPro;
		if (aiMeter) aiMeter.organization = kitOrgConfig;
	});

	it("a free organization's per-seat pool = perSeat × members, granted grow-only", async () => {
		setFreeCredits({ ai_tokens: { perSeat: 1_000 } });
		mocks.countOrganizationMembers.mockResolvedValue(4);
		const state = await ensurePlanCredits(
			{ organizationId: "org-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.countOrganizationMembers).toHaveBeenCalledWith("org-1");
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({
				organizationId: "org-1",
				meterKey: "ai_tokens",
				amount: 4_000,
				growOnly: true,
			}),
		);
		expect(state.memberShares).toEqual({ ai_tokens: 1_000 });
	});

	it("a personal owner counts one seat and never queries members", async () => {
		setFreeCredits({ ai_tokens: { perSeat: 1_000 } });
		await ensurePlanCredits(
			{ userId: "u-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.countOrganizationMembers).not.toHaveBeenCalled();
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ amount: 1_000, growOnly: true }),
		);
	});

	it("flat grants on a pool meter cost no member-count query and are not grow-only", async () => {
		setFreeCredits({ ai_tokens: 10_000 });
		await ensurePlanCredits(
			{ organizationId: "org-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.countOrganizationMembers).not.toHaveBeenCalled();
		expect(mocks.ensurePlanRecurringCreditsTx).toHaveBeenCalledWith(
			expect.not.objectContaining({ growOnly: true }),
		);
	});

	it("a perMember meter splits a flat grant across the members", async () => {
		if (aiMeter) aiMeter.organization = { allocation: "perMember" };
		setFreeCredits({ ai_tokens: 10_000 });
		mocks.countOrganizationMembers.mockResolvedValue(4);
		const result = await ensureCreditsBeforeConsume(
			{ organizationId: "org-1" },
			"ai_tokens",
		);
		expect(result.memberIncluded).toBe(2_500);
	});

	it("a seat-based provider plan counts its billed seats and raises a running period when seats grew", async () => {
		CREDITS.pro = { ai_tokens: { perSeat: 300 } };
		const periodEnd = new Date(NOW.getTime() + 20 * DAY);
		const live = sub("ACTIVE", { id: "p-pro", currentPeriodEnd: periodEnd });
		mocks.getCreditManagingSubscriptionsForOwner.mockResolvedValue([live]);
		mocks.getOrgEntitlement.mockResolvedValue({
			planId: "pro",
			sources: [
				{
					kind: "provider",
					planId: "pro",
					tier: "pro",
					purchaseId: "p-pro",
					status: "ACTIVE",
					quantity: 5,
				},
				{ kind: "free", planId: "free", tier: "free" },
			],
		});
		setFreeCredits({});
		mocks.getCreditBalance.mockResolvedValue({
			recurringGranted: 900,
			recurringPeriodEnd: periodEnd,
		});
		mocks.raiseRecurringGrantTx.mockResolvedValue(true);
		const state = await ensurePlanCredits(
			{ organizationId: "org-1" },
			{ meterKeys: ["ai_tokens"], now: NOW },
		);
		expect(mocks.countOrganizationMembers).not.toHaveBeenCalled();
		expect(mocks.raiseRecurringGrantTx).toHaveBeenCalledWith({
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 1_500,
			periodEnd,
		});
		expect(state.granted).toEqual(["ai_tokens"]);
		expect(mocks.ensurePlanRecurringCreditsTx).not.toHaveBeenCalled();
	});
});
