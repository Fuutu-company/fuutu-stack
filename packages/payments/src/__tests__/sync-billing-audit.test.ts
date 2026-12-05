import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderEvent } from "../types";

// Provider-confirmed billing changes are audited with the provider as
// actor, once per change (a redelivery takes the dedup path).
const mockCreatePurchase = vi.fn();
const mockGetPurchaseByProviderSubscriptionId = vi.fn();
const mockGetPurchaseByCheckoutEventId = vi.fn();
const mockSetOrganizationPaymentsCustomerId = vi.fn();

vi.mock("@fuutu/db", () => ({
	// Live subscriptions and plans for the credit merge (leading plan per meter).
	getCreditManagingSubscriptionsForOwner: vi.fn(async () => []),
	getActiveSubscriptionsForOwner: vi.fn().mockResolvedValue([]),
	getActiveOneTimePlanPurchase: vi.fn().mockResolvedValue(null),
	createPurchase: mockCreatePurchase,
	updatePurchase: vi.fn(),
	getPurchaseByProviderSubscriptionId: mockGetPurchaseByProviderSubscriptionId,
	getPurchaseByCheckoutEventId: mockGetPurchaseByCheckoutEventId,
	getPurchasesByOrganizationId: vi.fn().mockResolvedValue([]),
	getPurchasesByUserId: vi.fn().mockResolvedValue([]),
	getActiveSubscriptionForUser: vi.fn(),
	getActiveSubscriptionForOrganization: vi.fn(),
	getCreditBalance: vi.fn().mockResolvedValue(null),
	setPaymentsCustomerId: vi.fn(),
	setOrganizationPaymentsCustomerId: mockSetOrganizationPaymentsCustomerId,
	upsertInvoiceByProviderId: vi.fn(),
	isUniqueViolation: () => false,
}));

vi.mock("@fuutu/credits", () => ({
	grantRecurringCredits: vi.fn(),
	grantTopUpCredits: vi.fn(),
	resetRecurringCredits: vi.fn(),
}));

const mockAuditRecord = vi.fn();
vi.mock("@fuutu/logs", () => ({
	audit: { record: mockAuditRecord },
	createLogger: () => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
	}),
}));

vi.mock("@fuutu/env/saas", () => ({ env: { NODE_ENV: "test" } }));

const mockDispatchEvent = vi.fn();
vi.mock("@fuutu/webhooks", () => ({ dispatchEvent: mockDispatchEvent }));

vi.mock("../config.server", async (importOriginal) => ({
	...(await importOriginal<typeof import("../config.server")>()),
	getPlanIdForProductId: (productId: string) =>
		({ prod_1: "pro", prod_old: "starter", prod_new: "pro" })[productId],
}));

const { processWebhookEvents } = await import("../sync");

const PROVIDER_ID = "test-provider";

const activation: ProviderEvent = {
	type: "subscription.activated",
	subscriptionId: "sub_1",
	customerId: "cust_1",
	productId: "prod_1",
	status: "ACTIVE",
	metadata: { organization_id: "org_1" },
};

const checkout: ProviderEvent = {
	type: "checkout.completed",
	eventId: "evt_1",
	productId: "prod_once",
	metadata: { user_id: "user_1" },
};

const audited = () => mockAuditRecord.mock.calls;

describe("processWebhookEvents — billing audit rows", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockDispatchEvent.mockResolvedValue(undefined);
		mockAuditRecord.mockResolvedValue(undefined);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
	});

	it("records a new org subscription in the org's log with the provider as actor", async () => {
		await processWebhookEvents(PROVIDER_ID, [activation]);
		expect(audited()).toEqual([
			[
				"billing.subscription.created",
				expect.objectContaining({
					userId: null,
					organizationId: "org_1",
					actorType: "provider",
					actorId: PROVIDER_ID,
					targetType: "subscription",
					targetId: "sub_1",
					details: {
						planId: "pro",
						status: "ACTIVE",
						provider: PROVIDER_ID,
					},
				}),
			],
		]);
	});

	it("records a personal one-time purchase for its owner, once across redeliveries", async () => {
		await processWebhookEvents(PROVIDER_ID, [checkout]);
		mockGetPurchaseByCheckoutEventId.mockResolvedValue({
			id: "purchase_1",
			userId: "user_1",
			organizationId: null,
		});
		await processWebhookEvents(PROVIDER_ID, [checkout]);
		expect(audited()).toEqual([
			[
				"billing.invoice.paid",
				expect.objectContaining({
					userId: "user_1",
					organizationId: null,
					actorType: "provider",
					targetType: "purchase",
					targetId: "purchase_1",
				}),
			],
		]);
	});

	it("records a plan change as { from, to }", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			productId: "prod_old",
			priceId: "prod_old",
			userId: null,
			organizationId: "org_1",
			currentPeriodEnd: null,
		});
		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "subscription.updated",
				subscriptionId: "sub_1",
				productId: "prod_new",
				status: "ACTIVE",
				metadata: { organization_id: "org_1" },
			},
		]);
		const call = audited().find(
			([id]) => id === "billing.subscription.updated",
		);
		expect(call?.[1]).toMatchObject({
			organizationId: "org_1",
			targetId: "sub_1",
			details: { planId: "pro", provider: PROVIDER_ID },
			changes: { planId: { from: "starter", to: "pro" } },
		});
	});

	it("never fails the sync when the audit log does", async () => {
		mockAuditRecord.mockRejectedValue(new Error("audit down"));
		await expect(
			processWebhookEvents(PROVIDER_ID, [activation]),
		).resolves.not.toThrow();
		expect(mockDispatchEvent).toHaveBeenCalled();
	});
});
