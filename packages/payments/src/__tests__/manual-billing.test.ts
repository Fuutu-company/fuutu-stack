import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Manual billing (`../manual-billing`): admin-assigned plans as
 * `provider: "manual"` purchases — off by default, never a payment
 * provider, never superseded.
 */

const mocks = vi.hoisted(() => ({
	createPurchase: vi.fn(),
	getPurchaseById: vi.fn(),
	getPurchasesForOwnerByProvider: vi.fn(),
	updatePurchase: vi.fn(),
	dispatchEvent: vi.fn(),
	notifyPurchaseChanged: vi.fn(),
}));

vi.mock("@fuutu/db", () => ({
	// The exclusive create (one live manual plan per owner); `null` = a
	// parallel assign won.
	createExclusiveSubscriptionPurchase: (input: unknown) =>
		mocks.createPurchase(input),
	getPurchaseById: mocks.getPurchaseById,
	getPurchasesForOwnerByProvider: mocks.getPurchasesForOwnerByProvider,
	updatePurchase: mocks.updatePurchase,
}));
vi.mock("@fuutu/webhooks", () => ({ dispatchEvent: mocks.dispatchEvent }));
vi.mock("@fuutu/env/saas", () => ({ env: { NODE_ENV: "test" } }));
vi.mock("../extensions", () => ({
	notifyPurchaseChanged: mocks.notifyPurchaseChanged,
}));
vi.mock("../config.server", () => ({
	getOneTimePlanPriceIds: () => [],
	// Provider products: "prod-pro" maps to pro; nothing else maps.
	getPlanIdForProductId: (id: string) =>
		id === "prod-pro" ? "pro" : undefined,
	getPlanForProductId: () => undefined,
}));

import { isAddonPlan, planIdOfPurchase } from "../billing-policy";
import {
	MANUAL_PROVIDER_ID,
	manualPriceId,
	paymentsConfig,
	planIdOfManualPrice,
} from "../config";
import {
	assignableManualPlans,
	assignManualPlan,
	ManualBillingError,
	removeManualPlan,
	updateManualPlan,
} from "../manual-billing";
import { resolvePaymentProvider, resolvePaymentProviderById } from "../resolve";
import type { PaymentProvider } from "../types";

const NOW = new Date("2026-12-05T10:00:00Z");
const DAY = 86_400_000;
const kitManual = structuredClone(paymentsConfig.manualBilling);
const kitProvider = paymentsConfig.provider;
const kitCustom = paymentsConfig.customProvider;

function row(extra: Record<string, unknown> = {}) {
	return {
		id: "pur-1",
		type: "SUBSCRIPTION",
		status: "ACTIVE",
		provider: MANUAL_PROVIDER_ID,
		priceId: manualPriceId("pro"),
		productId: null,
		subscriptionId: "manual_x",
		quantity: 1,
		currentPeriodEnd: null,
		userId: null,
		organizationId: "org-1",
		createdAt: new Date("2026-11-01T00:00:00Z"),
		metadata: {
			manual: {
				assignedById: "admin-1",
				assignedAt: "2026-11-01T00:00:00.000Z",
				reason: "partner deal",
				customerNote: "Welcome!",
			},
		},
		...extra,
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	paymentsConfig.manualBilling = { ...kitManual, enabled: true };
	mocks.getPurchasesForOwnerByProvider.mockResolvedValue([]);
	mocks.createPurchase.mockImplementation(async (input) => ({
		...row(),
		...input,
		id: "pur-new",
		createdAt: NOW,
	}));
	mocks.updatePurchase.mockImplementation(async (input) => ({
		...row(),
		...input,
	}));
});

afterEach(() => {
	paymentsConfig.manualBilling = kitManual;
	paymentsConfig.provider = kitProvider;
	paymentsConfig.customProvider = kitCustom;
});

const orgOwner = { organizationId: "org-1" };

describe("manual billing is off by default", () => {
	it("the kit default is off", () => {
		expect(kitManual.enabled).toBe(false);
		expect(kitManual.notificationChannels).toEqual(["in-app"]);
		expect(kitManual.reminderDays).toBe(7);
	});

	it("every change is refused while it is off", async () => {
		paymentsConfig.manualBilling = { ...kitManual, enabled: false };
		await expect(
			assignManualPlan({
				owner: orgOwner,
				planId: "pro",
				endsAt: null,
				assignedById: "admin-1",
				reason: "x",
			}),
		).rejects.toMatchObject({ code: "disabled" });
		await expect(
			updateManualPlan({ purchaseId: "pur-1", changedById: "a", reason: "x" }),
		).rejects.toMatchObject({ code: "disabled" });
		await expect(
			removeManualPlan({ purchaseId: "pur-1", removedById: "a", reason: "x" }),
		).rejects.toMatchObject({ code: "disabled" });
		expect(mocks.createPurchase).not.toHaveBeenCalled();
		expect(mocks.updatePurchase).not.toHaveBeenCalled();
	});
});

describe("assignManualPlan", () => {
	it("unlimited: an ACTIVE subscription without an end, carrying who and why", async () => {
		const { plan, change } = await assignManualPlan({
			owner: orgOwner,
			planId: "pro",
			endsAt: null,
			assignedById: "admin-1",
			reason: "partner deal",
			customerNote: "Welcome!",
			now: NOW,
		});
		expect(mocks.createPurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "SUBSCRIPTION",
				status: "ACTIVE",
				provider: "manual",
				priceId: "manual:pro",
				currentPeriodEnd: null,
				organizationId: "org-1",
				metadata: {
					manual: {
						assignedById: "admin-1",
						assignedAt: NOW.toISOString(),
						reason: "partner deal",
						customerNote: "Welcome!",
					},
				},
			}),
		);
		expect(plan).toMatchObject({ planId: "pro", active: true, endsAt: null });
		expect(change).toMatchObject({
			kind: "assign",
			planId: { from: null, to: "pro" },
		});
		expect(mocks.notifyPurchaseChanged).toHaveBeenCalledWith(null, "org-1");
	});

	it("timed: SCHEDULED_CANCEL ending at the chosen date (access ends by itself)", async () => {
		const endsAt = new Date(NOW.getTime() + 30 * DAY);
		await assignManualPlan({
			owner: { userId: "user-1" },
			planId: "pro",
			endsAt,
			assignedById: "admin-1",
			reason: "trial extension",
			now: NOW,
		});
		expect(mocks.createPurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				status: "SCHEDULED_CANCEL",
				currentPeriodEnd: endsAt,
				userId: "user-1",
			}),
		);
	});

	it("outgoing webhooks carry provider manual", async () => {
		await assignManualPlan({
			owner: orgOwner,
			planId: "pro",
			endsAt: null,
			assignedById: "admin-1",
			reason: "x",
			now: NOW,
		});
		expect(mocks.dispatchEvent).toHaveBeenCalledWith(
			expect.objectContaining({
				event: "subscription.created",
				organizationId: "org-1",
				payload: expect.objectContaining({
					provider: "manual",
					planId: "pro",
				}),
			}),
		);
	});

	it.each([
		["an unknown plan", { planId: "gold" }, "unknown_plan"],
		// Every owner has the free plan already.
		["the free plan", { planId: "free" }, "unknown_plan"],
		[
			"an end in the past",
			{ endsAt: new Date(NOW.getTime() - DAY) },
			"ends_in_past",
		],
		[
			"an end beyond 10 years",
			{ endsAt: new Date(NOW.getTime() + 11 * 366 * DAY) },
			"term_too_long",
		],
	])("refuses %s", async (_label, override, code) => {
		await expect(
			assignManualPlan({
				owner: orgOwner,
				planId: "pro",
				endsAt: null,
				assignedById: "admin-1",
				reason: "x",
				now: NOW,
				...override,
			}),
		).rejects.toMatchObject({ code });
		expect(mocks.createPurchase).not.toHaveBeenCalled();
	});

	it("refuses a second active manual plan for the same owner", async () => {
		mocks.getPurchasesForOwnerByProvider.mockResolvedValue([row()]);
		await expect(
			assignManualPlan({
				owner: orgOwner,
				planId: "pro",
				endsAt: null,
				assignedById: "admin-1",
				reason: "x",
				now: NOW,
			}),
		).rejects.toBeInstanceOf(ManualBillingError);
	});

	it("a parallel assign that won the race is reported as already assigned", async () => {
		mocks.createPurchase.mockResolvedValueOnce(null);
		await expect(
			assignManualPlan({
				owner: orgOwner,
				planId: "pro",
				endsAt: null,
				assignedById: "admin-1",
				reason: "x",
				now: NOW,
			}),
		).rejects.toMatchObject({ code: "already_assigned" });
	});

	it("an ended manual plan does not block a new one", async () => {
		mocks.getPurchasesForOwnerByProvider.mockResolvedValue([
			row({
				status: "CANCELED",
				currentPeriodEnd: new Date(NOW.getTime() - DAY),
			}),
		]);
		await assignManualPlan({
			owner: orgOwner,
			planId: "pro",
			endsAt: null,
			assignedById: "admin-1",
			reason: "x",
			now: NOW,
		});
		expect(mocks.createPurchase).toHaveBeenCalled();
	});
});

describe("assignableManualPlans", () => {
	it("offers paid plans only — never the free plan or an add-on", () => {
		const plans = assignableManualPlans(orgOwner);
		expect(plans).toContain("pro");
		expect(plans).not.toContain("free");
		expect(plans.some((id) => isAddonPlan(id))).toBe(false);
	});
});

describe("updateManualPlan", () => {
	const timed = (days: number) =>
		row({
			status: "SCHEDULED_CANCEL",
			currentPeriodEnd: new Date(NOW.getTime() + days * DAY),
		});

	it.each([
		[
			"extend",
			timed(10),
			new Date(NOW.getTime() + 40 * DAY),
			"SCHEDULED_CANCEL",
		],
		[
			"shorten",
			timed(40),
			new Date(NOW.getTime() + 10 * DAY),
			"SCHEDULED_CANCEL",
		],
		["to_unlimited", timed(10), null, "ACTIVE"],
		[
			"to_limited",
			row(),
			new Date(NOW.getTime() + 10 * DAY),
			"SCHEDULED_CANCEL",
		],
	] as const)("%s", async (term, current, endsAt, status) => {
		mocks.getPurchaseById.mockResolvedValue(current);
		const { change } = await updateManualPlan({
			purchaseId: "pur-1",
			endsAt,
			changedById: "admin-2",
			reason: "renegotiated",
			now: NOW,
		});
		expect(change.term).toBe(term);
		expect(mocks.updatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({ status, currentPeriodEnd: endsAt }),
		);
	});

	it("changes the plan and the customer note, keeps who assigned it", async () => {
		mocks.getPurchaseById.mockResolvedValue(row());
		const { change } = await updateManualPlan({
			purchaseId: "pur-1",
			planId: "enterprise",
			customerNote: "Upgraded",
			changedById: "admin-2",
			reason: "upsell",
			now: NOW,
		});
		expect(change).toMatchObject({
			planId: { from: "pro", to: "enterprise" },
			customerNoteChanged: true,
			term: "unchanged",
		});
		expect(mocks.updatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				priceId: "manual:enterprise",
				metadata: {
					manual: expect.objectContaining({
						assignedById: "admin-1",
						customerNote: "Upgraded",
						lastChangedById: "admin-2",
						lastReason: "upsell",
					}),
				},
			}),
		);
		expect(mocks.dispatchEvent).toHaveBeenCalledWith(
			expect.objectContaining({
				event: "subscription.updated",
				payload: expect.objectContaining({ provider: "manual" }),
			}),
		);
	});

	it("never touches a provider purchase", async () => {
		mocks.getPurchaseById.mockResolvedValue(
			row({ provider: "creem", priceId: "price-pro" }),
		);
		await expect(
			updateManualPlan({
				purchaseId: "pur-1",
				endsAt: null,
				changedById: "admin-2",
				reason: "x",
				now: NOW,
			}),
		).rejects.toMatchObject({ code: "not_found" });
		expect(mocks.updatePurchase).not.toHaveBeenCalled();
	});

	it("refuses an ended plan", async () => {
		mocks.getPurchaseById.mockResolvedValue(
			row({
				status: "SCHEDULED_CANCEL",
				currentPeriodEnd: new Date(NOW.getTime() - DAY),
			}),
		);
		await expect(
			updateManualPlan({
				purchaseId: "pur-1",
				endsAt: null,
				changedById: "admin-2",
				reason: "x",
				now: NOW,
			}),
		).rejects.toMatchObject({ code: "ended" });
	});
});

describe("removeManualPlan", () => {
	it("ends the plan now (CANCELED) and emits subscription.canceled with provider manual", async () => {
		mocks.getPurchaseById.mockResolvedValue(row());
		const { change, plan } = await removeManualPlan({
			purchaseId: "pur-1",
			removedById: "admin-2",
			reason: "contract ended",
			now: NOW,
		});
		expect(mocks.updatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({ status: "CANCELED", currentPeriodEnd: NOW }),
		);
		expect(plan.active).toBe(false);
		expect(change).toMatchObject({ kind: "remove", planId: { to: null } });
		expect(mocks.dispatchEvent).toHaveBeenCalledWith(
			expect.objectContaining({
				event: "subscription.canceled",
				payload: expect.objectContaining({ provider: "manual" }),
			}),
		);
	});
});

describe('"manual" is never a payment provider', () => {
	it("resolvePaymentProviderById never returns a provider for manual rows", () => {
		expect(resolvePaymentProviderById("manual")).toBeNull();
		paymentsConfig.customProvider = { id: "manual" } as PaymentProvider;
		expect(resolvePaymentProviderById("manual")).toBeNull();
	});

	it("a custom provider may not take the reserved id (checkout and incoming webhooks fail loud)", () => {
		paymentsConfig.provider = "custom";
		paymentsConfig.customProvider = { id: "manual" } as PaymentProvider;
		expect(() => resolvePaymentProvider()).toThrow(/reserved id "manual"/);
	});

	it("only a manual row maps a manual price id to a plan", () => {
		expect(
			planIdOfPurchase({
				provider: "manual",
				priceId: "manual:pro",
				productId: null,
			}),
		).toBe("pro");
		// A provider row with a crafted price id gets no plan from the prefix.
		expect(
			planIdOfPurchase({
				provider: "creem",
				priceId: "manual:pro",
				productId: null,
			}),
		).toBeNull();
		expect(planIdOfManualPrice("manual:nope")).toBeNull();
		expect(planIdOfManualPrice("manual:__proto__")).toBeNull();
	});
});
