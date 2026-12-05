import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Kit tests run on a fixed plan catalog (@fuutu/test-utils), not the
// app's PLANS — an app that replaces its catalog keeps them meaningful.
vi.mock("../config", async (importOriginal) => ({
	...(await importOriginal<typeof import("../config")>()),
	...(await import("@fuutu/test-utils")).planCatalogFixture,
}));

// Mock @fuutu/db — we're testing the sync logic, not DB writes
const mockCreatePurchase = vi.fn();
const mockUpdatePurchase = vi.fn();
const mockGetPurchaseByProviderSubscriptionId = vi.fn();
const mockGetPurchaseByCheckoutEventId = vi.fn();
const mockGetPurchasesByOrganizationId = vi.fn();
const mockGetPurchasesByUserId = vi.fn();
const mockUpsertInvoiceByProviderId = vi.fn();
const mockGetCreditBalance = vi.fn(
	async (_opts: {
		userId?: string;
		organizationId?: string;
		meterKey: string;
	}): Promise<{ recurringGranted: number; recurringPeriodEnd: Date } | null> =>
		null,
);

vi.mock("@fuutu/db", () => ({
	// Live subscriptions for the credit merge (leading plan per meter).
	getCreditManagingSubscriptionsForOwner: vi.fn(async () => []),
	createPurchase: mockCreatePurchase,
	updatePurchase: mockUpdatePurchase,
	getPurchaseByProviderSubscriptionId: mockGetPurchaseByProviderSubscriptionId,
	getCreditBalance: mockGetCreditBalance,
	getPurchaseByCheckoutEventId: mockGetPurchaseByCheckoutEventId,
	getPurchasesByOrganizationId: mockGetPurchasesByOrganizationId,
	getPurchasesByUserId: mockGetPurchasesByUserId,
	getActiveSubscriptionForUser: vi.fn(),
	getActiveSubscriptionForOrganization: vi.fn(),
	getActiveSubscriptionsForOwner: vi.fn().mockResolvedValue([]),
	getOneTimePurchaseByPaymentRef: vi.fn().mockResolvedValue(null),
	PURCHASE_PAYMENT_REF_KEY: "fuutu_payment_ref",
	setPaymentsCustomerId: vi.fn(),
	setOrganizationPaymentsCustomerId: vi.fn(),
	upsertInvoiceByProviderId: mockUpsertInvoiceByProviderId,
	// Real implementation — the sync layer relies on P2002 detection to
	// recover from find-then-create races on unique indexes.
	isUniqueViolation: (err: unknown) =>
		err instanceof Error && "code" in err && err.code === "P2002",
}));

// Mock @fuutu/credits — sync delegates credit mutations to its public API
const mockGrantRecurringCredits = vi.fn();
const mockGrantTopUpCredits = vi.fn();
const mockResetRecurringCredits = vi.fn();

vi.mock("@fuutu/credits", () => ({
	grantRecurringCredits: mockGrantRecurringCredits,
	grantTopUpCredits: mockGrantTopUpCredits,
	resetRecurringCredits: mockResetRecurringCredits,
	revokeRecurringCredits: vi.fn(),
	revokeTopUpCredits: vi.fn(),
}));

const mockLogWarn = vi.hoisted(() => vi.fn());
vi.mock("@fuutu/logs", () => ({
	createLogger: () => ({
		info: vi.fn(),
		warn: mockLogWarn,
		error: vi.fn(),
		debug: vi.fn(),
	}),
}));

vi.mock("@fuutu/env/saas", () => ({
	env: {
		PAYMENTS_PROVIDER: "polar",
		PAYMENTS_PRO_PRICE_ID: "test-pro-price",
		PAYMENTS_PRO_YEARLY_PRICE_ID: "test-pro-yearly",
		CREDITS_AI_TOKENS_100K_PRICE_ID: "test-100k",
		CREDITS_AI_TOKENS_500K_PRICE_ID: "test-500k",
		CREDITS_API_CALLS_50K_PRICE_ID: "test-50k",
		NODE_ENV: "test",
	},
}));

// Providers by id for the provider status lookups (resume confirmation);
// empty = no provider resolves, like the unknown "test-provider" id.
const providers = vi.hoisted(() => ({
	byId: {} as Record<string, unknown>,
}));
vi.mock("../resolve", () => ({
	resolvePaymentProvider: () => providers.byId["test-provider"] ?? null,
	resolvePaymentProviderById: (id: string) => providers.byId[id] ?? null,
}));

const { processWebhookEvents } = await import("../sync");
const { onPurchaseChanged } = await import("../extensions");

import {
	PaymentsDisabledError,
	type ProviderEvent,
	WebhookConfigError,
} from "../types";

const PROVIDER_ID = "test-provider";

function makeSubscriptionEvent(
	overrides: Partial<ProviderEvent> = {},
): ProviderEvent {
	return {
		type: "subscription.activated",
		subscriptionId: "sub_123",
		customerId: "cust_123",
		productId: "prod_123",
		status: "ACTIVE",
		metadata: { user_id: "user_123", organization_id: "org_123" },
		...overrides,
	};
}

describe("processWebhookEvents", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockGetCreditBalance.mockReset().mockResolvedValue(null);
	});

	it("creates a new purchase on subscription.activated", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchasesByOrganizationId.mockResolvedValue([]);
		mockCreatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [makeSubscriptionEvent()]);

		// Owner XOR: when both ids arrive in metadata, the organization owns
		// the billing relationship (user_id stays in metadata only).
		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "SUBSCRIPTION",
				status: "ACTIVE",
				provider: PROVIDER_ID,
				subscriptionId: "sub_123",
				productId: "prod_123",
				userId: null,
				organizationId: "org_123",
			}),
		);
	});

	it("updates an existing purchase on subscription.updated", async () => {
		const existing = { id: "purchase_1", status: "ACTIVE" };
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(existing);
		mockUpdatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated", status: "ACTIVE" }),
		]);

		expect(mockUpdatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "purchase_1",
				status: "ACTIVE",
			}),
		);
		expect(mockCreatePurchase).not.toHaveBeenCalled();
	});

	it("subscription.updated with a new product id updates productId and priceId", async () => {
		// Plan switch inside one subscription (Creem portal product switch,
		// Stripe price change): plan resolution reads productId first, so a
		// stale productId would keep the old plan.
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
		});
		mockUpdatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.updated",
				productId: "prod_new",
			}),
		]);

		expect(mockUpdatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "purchase_1",
				productId: "prod_new",
				priceId: "prod_new",
			}),
		);
	});

	it("keeps productId in sync while a protected status is kept", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "SCHEDULED_CANCEL",
		});
		mockUpdatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.renewed",
				productId: "prod_new",
			}),
		]);

		const call = mockUpdatePurchase.mock.calls[0]?.[0];
		expect(call).toMatchObject({ productId: "prod_new", priceId: "prod_new" });
		expect(call.status).toBeUndefined();
	});

	it("leaves productId untouched when the event reports no product", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
		});
		mockUpdatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.updated",
				productId: undefined,
			}),
		]);

		const call = mockUpdatePurchase.mock.calls[0]?.[0];
		expect(call).not.toHaveProperty("productId");
		expect(call).not.toHaveProperty("priceId");
	});

	it("does not overwrite SCHEDULED_CANCEL with ACTIVE on renewal", async () => {
		const existing = { id: "purchase_1", status: "SCHEDULED_CANCEL" };
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(existing);
		mockUpdatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.renewed", status: "ACTIVE" }),
		]);

		// Should NOT set status to ACTIVE — keeps SCHEDULED_CANCEL
		expect(mockUpdatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "purchase_1",
			}),
		);
		const call = mockUpdatePurchase.mock.calls[0]?.[0];
		expect(call.status).toBeUndefined();
	});

	it("sets SCHEDULED_CANCEL when subscription.canceled has future period end", async () => {
		const existing = { id: "purchase_1", status: "ACTIVE" };
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(existing);
		mockUpdatePurchase.mockClear();

		const future = new Date();
		future.setDate(future.getDate() + 10);

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.canceled",
				status: "CANCELED",
				currentPeriodEnd: future,
			}),
		]);

		expect(mockUpdatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "purchase_1",
				status: "SCHEDULED_CANCEL",
			}),
		);
	});

	it("sets CANCELED when subscription.canceled has past period end", async () => {
		const existing = { id: "purchase_1", status: "ACTIVE" };
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(existing);
		mockUpdatePurchase.mockClear();

		const past = new Date();
		past.setDate(past.getDate() - 10);

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.canceled",
				status: "CANCELED",
				currentPeriodEnd: past,
			}),
		]);

		expect(mockUpdatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "purchase_1",
				status: "CANCELED",
			}),
		);
	});

	it("creates one-time purchase on checkout.completed without subscription", async () => {
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				customerId: "cust_123",
				productId: "prod_456",
				metadata: { user_id: "user_123" },
			},
		]);

		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "ONE_TIME",
				status: "ACTIVE",
				provider: PROVIDER_ID,
				productId: "prod_456",
				userId: "user_123",
			}),
		);
	});

	it("creates subscription purchase on checkout.completed with subscriptionId", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchasesByUserId.mockResolvedValue([]);
		mockCreatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				subscriptionId: "sub_123",
				productId: "prod_456",
				metadata: { user_id: "user_123" },
			},
		]);

		// checkout.completed with subscriptionId is treated as subscription activation
		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "SUBSCRIPTION",
				subscriptionId: "sub_123",
			}),
		);
	});

	it("cancels old subscriptions when a new one activates for the same org", async () => {
		const oldPurchase = {
			id: "old_purchase",
			type: "SUBSCRIPTION",
			subscriptionId: "sub_old",
			status: "ACTIVE",
		};
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchasesByOrganizationId.mockResolvedValue([oldPurchase]);
		mockUpdatePurchase.mockClear();
		mockCreatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				subscriptionId: "sub_new",
				metadata: { organization_id: "org_123" },
			}),
		]);

		// Old subscription should be canceled
		expect(mockUpdatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "old_purchase",
				status: "CANCELED",
			}),
		);
		// New purchase should be created
		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				subscriptionId: "sub_new",
			}),
		);
	});

	it("skips events without subscriptionId for subscription types", async () => {
		mockCreatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "subscription.activated",
				productId: "prod_123",
				metadata: {},
			},
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
	});

	it("is idempotent — processing the same event twice doesn't create duplicates", async () => {
		const existing = { id: "purchase_1", status: "ACTIVE" };
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(existing);
		mockCreatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated" }),
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
		expect(mockUpdatePurchase).toHaveBeenCalledOnce();
	});

	it("rethrows when an event fails so the webhook handler returns 5xx", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
		});
		mockUpdatePurchase.mockRejectedValueOnce(new Error("db down"));

		await expect(
			processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({ type: "subscription.updated" }),
			]),
		).rejects.toThrow("1 webhook event(s) failed");
	});

	it("processes remaining events when one fails, then throws", async () => {
		mockGetPurchaseByProviderSubscriptionId
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ id: "purchase_2", status: "ACTIVE" });
		mockGetPurchasesByUserId.mockResolvedValue([]);
		mockCreatePurchase.mockRejectedValueOnce(new Error("insert failed"));

		await expect(
			processWebhookEvents(PROVIDER_ID, [
				{
					type: "checkout.completed",
					subscriptionId: "sub_new",
					productId: "prod_456",
					metadata: { user_id: "user_1" },
				},
				makeSubscriptionEvent({
					type: "subscription.updated",
					subscriptionId: "sub_2",
				}),
			]),
		).rejects.toThrow("1 webhook event(s) failed");

		// The second event was still processed despite the first failing
		expect(mockUpdatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({ id: "purchase_2" }),
		);
	});

	it("dedupes one-time checkout.completed by provider event id", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue({ id: "purchase_dup" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_dup",
				productId: "prod_456",
				metadata: { user_id: "user_123" },
			},
		]);

		expect(mockGetPurchaseByCheckoutEventId).toHaveBeenCalledWith(
			PROVIDER_ID,
			"evt_dup",
		);
		expect(mockCreatePurchase).not.toHaveBeenCalled();
	});

	it("stores the checkout event id in purchase.checkoutEventId for dedup", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_1",
				productId: "prod_456",
				metadata: { user_id: "user_123" },
			},
		]);

		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				checkoutEventId: "evt_1",
			}),
		);
	});

	it("grants top-up credits to the stored purchase owner on a deduplicated redelivery", async () => {
		// A redelivery carrying divergent owner metadata must still grant to
		// the owner recorded on the purchase — not to event metadata.
		mockGetPurchaseByCheckoutEventId.mockResolvedValue({
			id: "purchase_dup",
			userId: null,
			organizationId: "org_stored",
		});

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_dup",
				productId: "test-100k",
				metadata: {
					user_id: "forged_user",
					topup_id: "ai_tokens_100k",
				},
			},
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
		expect(mockGrantTopUpCredits).toHaveBeenCalledWith(
			expect.objectContaining({
				purchaseId: "purchase_dup",
				userId: undefined,
				organizationId: "org_stored",
			}),
		);
	});

	it("grants top-up credits to the stored owner when redelivery metadata has none", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue({
			id: "purchase_dup",
			userId: "user_stored",
			organizationId: null,
		});

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_dup",
				productId: "test-100k",
				metadata: { topup_id: "ai_tokens_100k" },
			},
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
		expect(mockGrantTopUpCredits).toHaveBeenCalledWith(
			expect.objectContaining({
				purchaseId: "purchase_dup",
				userId: "user_stored",
				organizationId: undefined,
			}),
		);
	});

	it("grants top-up credits to the winning purchase when create loses a redelivery race", async () => {
		// A concurrent redelivery committed first — createPurchase throws
		// P2002. The grant must target the winning row (a prior attempt may
		// have inserted the purchase but failed the grant), not be skipped.
		mockGetPurchaseByCheckoutEventId
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({
				id: "purchase_winner",
				userId: null,
				organizationId: "org_winner",
			});
		const uniqueErr = Object.assign(new Error("unique"), { code: "P2002" });
		mockCreatePurchase.mockRejectedValueOnce(uniqueErr);

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_race",
				productId: "test-100k",
				metadata: {
					user_id: "forged_user",
					topup_id: "ai_tokens_100k",
				},
			},
		]);

		expect(mockGrantTopUpCredits).toHaveBeenCalledWith(
			expect.objectContaining({
				purchaseId: "purchase_winner",
				userId: undefined,
				organizationId: "org_winner",
			}),
		);
	});

	it("propagates a unique violation that cannot be attributed to a winning purchase", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		const uniqueErr = Object.assign(new Error("unique"), { code: "P2002" });
		mockCreatePurchase.mockRejectedValueOnce(uniqueErr);

		// A P2002 on a different constraint is not a dedup race — it must
		// propagate so the provider retries instead of dropping the event.
		await expect(
			processWebhookEvents(PROVIDER_ID, [
				{
					type: "checkout.completed",
					eventId: "evt_orphan",
					productId: "test-100k",
					metadata: {
						user_id: "user_1",
						topup_id: "ai_tokens_100k",
					},
				},
			]),
		).rejects.toThrow("1 webhook event(s) failed");

		expect(mockGrantTopUpCredits).not.toHaveBeenCalled();
	});

	it("propagates a unique violation when the event carries no eventId", async () => {
		const uniqueErr = Object.assign(new Error("unique"), { code: "P2002" });
		mockCreatePurchase.mockRejectedValueOnce(uniqueErr);

		// Without an eventId there is no dedup key to look up — the
		// violation is unattributable and must propagate.
		await expect(
			processWebhookEvents(PROVIDER_ID, [
				{
					type: "checkout.completed",
					productId: "test-100k",
					metadata: {
						user_id: "user_1",
						topup_id: "ai_tokens_100k",
					},
				},
			]),
		).rejects.toThrow("1 webhook event(s) failed");

		expect(mockGetPurchaseByCheckoutEventId).not.toHaveBeenCalled();
		expect(mockGrantTopUpCredits).not.toHaveBeenCalled();
	});

	it("re-attempts the top-up grant on a deduplicated redelivery", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue({ id: "purchase_dup" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_dup",
				productId: "test-100k",
				metadata: {
					user_id: "user_123",
					topup_id: "ai_tokens_100k",
				},
			},
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
		expect(mockGrantTopUpCredits).toHaveBeenCalledWith(
			expect.objectContaining({
				purchaseId: "purchase_dup",
				meterKey: "ai_tokens",
				amount: 100_000,
			}),
		);
	});

	it.each(["CANCELED", "EXPIRED"] as const)(
		"does not reactivate a %s subscription on a late renewal",
		async (status) => {
			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
				id: "purchase_1",
				status,
			});
			mockUpdatePurchase.mockClear();

			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.renewed",
					status: "ACTIVE",
				}),
			]);

			const call = mockUpdatePurchase.mock.calls[0]?.[0];
			expect(call).toBeDefined();
			expect(call.status).toBeUndefined();
		},
	);

	it.each(["CANCELED", "EXPIRED"] as const)(
		"does not grant plan credits on a late renewal for a %s subscription",
		async (status) => {
			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
				id: "purchase_1",
				status,
				userId: "user_123",
				metadata: { user_id: "user_123" },
			});

			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.renewed",
					productId: "test-pro-price",
					metadata: { user_id: "user_123" },
					currentPeriodEnd: new Date("2027-02-01"),
				}),
			]);

			expect(mockGrantRecurringCredits).not.toHaveBeenCalled();
			expect(mockResetRecurringCredits).not.toHaveBeenCalled();
		},
	);

	it.each(["CANCELED", "EXPIRED"] as const)(
		"does not reactivate a %s subscription on a late activation",
		async (status) => {
			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
				id: "purchase_1",
				status,
			});
			mockUpdatePurchase.mockClear();

			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.activated",
					status: "ACTIVE",
				}),
			]);

			const call = mockUpdatePurchase.mock.calls[0]?.[0];
			expect(call).toBeDefined();
			expect(call.status).toBeUndefined();
		},
	);

	// A late subscription.updated (a delivery retried hours later, sent
	// before the cancel or the failed charge) must never restore access:
	// terminal statuses stay terminal, and PAST_DUE recovers only on a
	// payment signal (Creem subscription.paid/active, Stripe invoice.paid,
	// Polar subscription.active — all activation-type events).
	it.each([
		["CANCELED", "ACTIVE"],
		["CANCELED", "SCHEDULED_CANCEL"],
		["CANCELED", "PAST_DUE"],
		["EXPIRED", "ACTIVE"],
		["EXPIRED", "TRIALING"],
		["PAST_DUE", "ACTIVE"],
		["PAST_DUE", "TRIALING"],
	] as const)(
		"a late subscription.updated keeps %s (event says %s)",
		async (stored, sent) => {
			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
				id: "purchase_1",
				status: stored,
			});
			mockUpdatePurchase.mockClear();

			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.updated",
					status: sent,
					units: 4,
				}),
			]);

			const call = mockUpdatePurchase.mock.calls[0]?.[0];
			expect(call).toBeDefined();
			expect(call.status).toBeUndefined();
			// The rest of the update still lands.
			expect(call.quantity).toBe(4);
		},
	);

	it.each(["SCHEDULED_CANCEL", "CANCELED"] as const)(
		"subscription.updated still ends a PAST_DUE subscription (%s)",
		async (sent) => {
			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
				id: "purchase_1",
				status: "PAST_DUE",
			});
			mockUpdatePurchase.mockClear();

			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({ type: "subscription.updated", status: sent }),
			]);

			expect(mockUpdatePurchase.mock.calls[0]?.[0].status).toBe(sent);
		},
	);

	it.each(["PAST_DUE", "PAUSED"] as const)(
		"recovers a %s subscription on subscription.activated",
		async (status) => {
			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
				id: "purchase_1",
				status,
				userId: "user_123",
			});
			mockUpdatePurchase.mockClear();

			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.activated",
					status: "ACTIVE",
					productId: "test-pro-price",
					metadata: { user_id: "user_123" },
				}),
			]);

			expect(mockUpdatePurchase).toHaveBeenCalledWith(
				expect.objectContaining({ id: "purchase_1", status: "ACTIVE" }),
			);
			// Mid-period recovery must not re-grant plan credits — the stored
			// protected status still gates the grant re-attempt.
			expect(mockGrantRecurringCredits).not.toHaveBeenCalled();
		},
	);

	it.each(["PAST_DUE", "PAUSED"] as const)(
		"recovers a %s subscription on subscription.renewed and resets credits",
		async (status) => {
			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
				id: "purchase_1",
				status,
				userId: "user_123",
			});
			mockUpdatePurchase.mockClear();

			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.renewed",
					status: "ACTIVE",
					productId: "test-pro-price",
					currentPeriodEnd: new Date("2027-02-01"),
					metadata: { user_id: "user_123" },
				}),
			]);

			expect(mockUpdatePurchase).toHaveBeenCalledWith(
				expect.objectContaining({ id: "purchase_1", status: "ACTIVE" }),
			);
			// Period-boundary recovery: a renewed-after-dunning carries a new
			// periodEnd and runs the normal renewal reset.
			expect(mockResetRecurringCredits).toHaveBeenCalledWith(
				expect.objectContaining({
					userId: "user_123",
					newPeriodEnd: new Date("2027-02-01"),
				}),
			);
			expect(mockGrantRecurringCredits).not.toHaveBeenCalled();
		},
	);

	it("keeps SCHEDULED_CANCEL on subscription.activated", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "SCHEDULED_CANCEL",
		});
		mockUpdatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.activated",
				status: "ACTIVE",
			}),
		]);

		const call = mockUpdatePurchase.mock.calls[0]?.[0];
		expect(call).toBeDefined();
		expect(call.status).toBeUndefined();
	});

	it("keeps PAST_DUE on checkout.completed (stale creation signal)", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "PAST_DUE",
		});
		mockUpdatePurchase.mockClear();

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "checkout.completed",
				status: "ACTIVE",
			}),
		]);

		const call = mockUpdatePurchase.mock.calls[0]?.[0];
		expect(call).toBeDefined();
		expect(call.status).toBeUndefined();
	});

	it("routes one_time.purchased to the one-time purchase handler", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_ot" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "one_time.purchased",
				eventId: "evt_ot",
				customerId: "cust_123",
				productId: "prod_ot",
				metadata: { user_id: "user_123" },
			},
		]);

		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "ONE_TIME",
				status: "ACTIVE",
				provider: PROVIDER_ID,
				productId: "prod_ot",
				userId: "user_123",
			}),
		);
	});

	it("warns via the one-time handler for a productId-less one_time.purchased", async () => {
		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "one_time.purchased",
				eventId: "evt_noprod",
				metadata: { user_id: "user_123" },
			},
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
		expect(mockGetPurchaseByProviderSubscriptionId).not.toHaveBeenCalled();
		expect(mockLogWarn).toHaveBeenCalledWith(
			"one-time purchase event without productId, skipping",
			expect.objectContaining({ type: "one_time.purchased" }),
		);
	});

	it("warns via the one-time handler for checkout.completed without subscriptionId or productId", async () => {
		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				metadata: { user_id: "user_123" },
			},
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
		expect(mockGetPurchaseByProviderSubscriptionId).not.toHaveBeenCalled();
		expect(mockLogWarn).toHaveBeenCalledWith(
			"one-time purchase event without productId, skipping",
			expect.objectContaining({ type: "checkout.completed" }),
		);
		expect(mockLogWarn).not.toHaveBeenCalledWith(
			"subscription event without subscriptionId, skipping",
			expect.anything(),
		);
	});

	it("does not treat one_time.purchased as a subscription activation", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_ot" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "one_time.purchased",
				subscriptionId: "sub_should_not_matter",
				productId: "prod_ot",
				metadata: { user_id: "user_123" },
			},
		]);

		// Even with a subscriptionId on the payload, the event type is
		// authoritative — the purchase is ONE_TIME, never SUBSCRIPTION.
		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({ type: "ONE_TIME" }),
		);
	});

	it("grants top-up credits from the CREDIT_TOPUPS catalog, not echoed metadata", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_topup" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_topup",
				productId: "test-500k",
				metadata: {
					user_id: "user_123",
					topup_id: "ai_tokens_500k",
					// Forged echoes — the catalog values must win.
					meter_key: "api_calls",
					amount: 1,
				},
			},
		]);

		expect(mockGrantTopUpCredits).toHaveBeenCalledWith(
			expect.objectContaining({
				purchaseId: "purchase_topup",
				meterKey: "ai_tokens",
				amount: 500_000,
				userId: "user_123",
			}),
		);
	});

	it("skips the credit grant when the paid product does not match the top-up package", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_swap" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_swap",
				// paid for the 100k package …
				productId: "test-100k",
				// … but claims the 500k package
				metadata: { user_id: "user_123", topup_id: "ai_tokens_500k" },
			},
		]);

		expect(mockGrantTopUpCredits).not.toHaveBeenCalled();
	});

	it("skips the credit grant when topup_id is not in CREDIT_TOPUPS", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_bad" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_bad",
				productId: "prod_x",
				metadata: {
					user_id: "user_123",
					topup_id: "not_a_real_topup",
					meter_key: "ai_tokens",
					amount: 999_999_999,
				},
			},
		]);

		expect(mockGrantTopUpCredits).not.toHaveBeenCalled();
	});

	it("grants plan credits via @fuutu/credits on subscription activation", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchasesByOrganizationId.mockResolvedValue([]);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ productId: "test-pro-price" }),
		]);

		// pro plan: ai_tokens=500k, api_calls=50k, documents="unlimited" (skipped)
		expect(mockGrantRecurringCredits).toHaveBeenCalledTimes(2);
		expect(mockGrantRecurringCredits).toHaveBeenCalledWith(
			expect.objectContaining({
				meterKey: "ai_tokens",
				amount: 500_000,
				organizationId: "org_123",
				userId: undefined,
			}),
		);
		expect(mockGrantRecurringCredits).toHaveBeenCalledWith(
			expect.objectContaining({ meterKey: "api_calls", amount: 50_000 }),
		);
	});

	it("resets recurring credits via @fuutu/credits on renewal, applying plan grants", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			userId: "user_123",
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.renewed",
				productId: "test-pro-price",
				currentPeriodEnd: new Date("2027-01-01"),
				metadata: { user_id: "user_123" },
			}),
		]);

		expect(mockResetRecurringCredits).toHaveBeenCalledWith(
			expect.objectContaining({
				userId: "user_123",
				newPeriodEnd: new Date("2027-01-01"),
				newGranted: { ai_tokens: 500_000, api_calls: 50_000 },
			}),
		);
	});

	it("re-attempts the credit grant on a redelivered subscription.activated", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			userId: "user_123",
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				productId: "test-pro-price",
				metadata: { user_id: "user_123" },
			}),
		]);

		// Grant ran against the existing purchase — a failed first delivery
		// (which propagates as 5xx) is recovered by the provider's retry.
		expect(mockGrantRecurringCredits).toHaveBeenCalledTimes(2);
	});

	it("skips already-granted meters on redelivery (no duplicate credit_event)", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			userId: "user_123",
		});
		const periodEnd = new Date("2027-01-01");
		mockGetCreditBalance.mockImplementation(
			async ({ meterKey }: { meterKey: string }) =>
				meterKey === "ai_tokens"
					? {
							recurringGranted: 500_000,
							recurringPeriodEnd: periodEnd,
						}
					: null,
		);

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				productId: "test-pro-price",
				currentPeriodEnd: periodEnd,
				metadata: { user_id: "user_123" },
			}),
		]);

		// ai_tokens balance already matches the grant → skipped;
		// api_calls balance missing → granted.
		expect(mockGrantRecurringCredits).toHaveBeenCalledTimes(1);
		expect(mockGrantRecurringCredits).toHaveBeenCalledWith(
			expect.objectContaining({ meterKey: "api_calls", amount: 50_000 }),
		);
	});

	it("skips an invoice.paid renewal that arrives before subscription.created, then converges", async () => {
		// Stripe does not guarantee webhook ordering — invoice.paid (mapped to
		// subscription.renewed) may be delivered before
		// customer.subscription.created. The early event has no purchase row
		// and no productId/owner metadata, so it is skipped rather than
		// creating a purchase without a product or owner. The subscription
		// event then converges state normally.
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "subscription.renewed",
				subscriptionId: "sub_123",
				customerId: "cust_123",
				status: "ACTIVE",
				currentPeriodEnd: new Date("2027-01-01"),
			},
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
		expect(mockGrantRecurringCredits).not.toHaveBeenCalled();

		// The real subscription.activated converges the state.
		mockGetPurchasesByOrganizationId.mockResolvedValue([]);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ productId: "test-pro-price" }),
		]);
		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({ subscriptionId: "sub_123" }),
		);
		expect(mockGrantRecurringCredits).toHaveBeenCalled();
	});

	it("orders subscription_grant before period_reset when invoice.paid follows creation", async () => {
		// Stripe delivers customer.subscription.created and the first
		// invoice.paid nearly simultaneously. The grant must land before the
		// renewal reset — a period_reset can never precede its
		// subscription_grant in the ledger. (A duplicate reset for the same
		// period is additionally CAS-guarded inside resetRecurringCreditsTx.)
		mockGetPurchaseByProviderSubscriptionId
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({
				id: "purchase_1",
				status: "ACTIVE",
				userId: "user_123",
				metadata: { user_id: "user_123" },
			});
		mockGetPurchasesByUserId.mockResolvedValue([]);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				productId: "test-pro-price",
				metadata: { user_id: "user_123" },
			}),
			makeSubscriptionEvent({
				type: "subscription.renewed",
				productId: "test-pro-price",
				metadata: { user_id: "user_123" },
				currentPeriodEnd: new Date("2027-02-01"),
			}),
		]);

		expect(mockGrantRecurringCredits).toHaveBeenCalled();
		expect(mockResetRecurringCredits).toHaveBeenCalledTimes(1);
		const grantOrder =
			mockGrantRecurringCredits.mock.invocationCallOrder[0] ?? 0;
		const resetOrder =
			mockResetRecurringCredits.mock.invocationCallOrder[0] ?? 0;
		expect(grantOrder).toBeGreaterThan(0);
		expect(grantOrder).toBeLessThan(resetOrder);
	});

	it("records a paid invoice row when a renewal event carries invoice data", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			userId: "user_123",
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.renewed",
				currentPeriodEnd: new Date("2027-02-01"),
				metadata: { user_id: "user_123" },
				invoice: {
					id: "in_123",
					url: "https://pay.stripe.com/invoice/in_123",
					pdfUrl: "https://pay.stripe.com/invoice/in_123.pdf",
					amount: "19.00",
					currency: "USD",
					status: "paid",
					issuedAt: new Date("2027-01-01"),
					paidAt: new Date("2027-01-01"),
				},
			}),
		]);

		expect(mockUpsertInvoiceByProviderId).toHaveBeenCalledWith(
			expect.objectContaining({
				providerInvoiceId: `${PROVIDER_ID}:in_123`,
				userId: "user_123",
				status: "paid",
				amount: "19.00",
			}),
		);
	});

	it("attributes an org-owned invoice to the checkout user_id from purchase metadata", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			userId: null,
			organizationId: "org_123",
			metadata: { organization_id: "org_123", user_id: "user_123" },
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.renewed",
				metadata: { organization_id: "org_123" },
				invoice: {
					id: "in_org",
					amount: "19.00",
					status: "paid",
				},
			}),
		]);

		expect(mockUpsertInvoiceByProviderId).toHaveBeenCalledWith(
			expect.objectContaining({
				organizationId: "org_123",
				userId: "user_123",
			}),
		);
	});

	it("does not write an invoice row for events without invoice data", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			userId: "user_123",
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated" }),
		]);

		expect(mockUpsertInvoiceByProviderId).not.toHaveBeenCalled();
	});

	it("treats a redelivered identical top-up event as a no-op (single purchase, idempotent grant)", async () => {
		mockGetPurchaseByCheckoutEventId
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ id: "purchase_topup", userId: "user_123" });
		mockCreatePurchase.mockResolvedValue({ id: "purchase_topup" });

		const topupEvent: ProviderEvent = {
			type: "checkout.completed",
			eventId: "evt_dup",
			productId: "test-100k",
			metadata: { user_id: "user_123", topup_id: "ai_tokens_100k" },
		};
		await processWebhookEvents(PROVIDER_ID, [topupEvent]);
		await processWebhookEvents(PROVIDER_ID, [topupEvent]);

		// Only one Purchase row — the dedup lookup short-circuits the second.
		expect(mockCreatePurchase).toHaveBeenCalledTimes(1);
		// The grant is re-attempted against the SAME purchaseId — a no-op at
		// the DB level via the credit_package(purchaseId) unique index.
		expect(mockGrantTopUpCredits).toHaveBeenCalledTimes(2);
		expect(mockGrantTopUpCredits).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({ purchaseId: "purchase_topup" }),
		);
	});

	it("propagates a grant failure so the webhook handler returns 5xx", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchasesByOrganizationId.mockResolvedValue([]);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });
		mockGrantRecurringCredits.mockRejectedValue(new Error("db down"));

		await expect(
			processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({ productId: "test-pro-price" }),
			]),
		).rejects.toThrow("1 webhook event(s) failed");
	});
});

describe("processWebhookEvents — purchased units", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockGetCreditBalance.mockReset().mockResolvedValue(null);
	});

	it("persists units as quantity on a new subscription purchase", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchasesByOrganizationId.mockResolvedValue([]);

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ units: 4 }),
		]);

		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({ subscriptionId: "sub_123", quantity: 4 }),
		);
	});

	it("persists units as quantity on a one-time purchase", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_units",
				productId: "prod_456",
				units: 3,
				metadata: { user_id: "user_123" },
			},
		]);

		expect(mockCreatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({ type: "ONE_TIME", quantity: 3 }),
		);
	});

	it("updates quantity when an existing subscription reports new units", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			organizationId: "org_123",
			userId: null,
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated", units: 9 }),
		]);

		expect(mockUpdatePurchase).toHaveBeenCalledWith(
			expect.objectContaining({ id: "purchase_1", quantity: 9 }),
		);
	});

	it("updates quantity even while a protected status is kept", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "SCHEDULED_CANCEL",
			organizationId: "org_123",
			userId: null,
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.renewed", units: 2 }),
		]);

		const call = mockUpdatePurchase.mock.calls[0]?.[0];
		expect(call).toMatchObject({ id: "purchase_1", quantity: 2 });
		expect(call.status).toBeUndefined();
	});

	it("leaves quantity untouched when the event reports no units", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			organizationId: "org_123",
			userId: null,
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated" }),
		]);

		expect(mockUpdatePurchase.mock.calls[0]?.[0]).not.toHaveProperty(
			"quantity",
		);
	});
});

describe("processWebhookEvents — onPurchaseChanged", () => {
	const handler = vi.fn();
	let unsubscribe: () => void = () => {};

	beforeEach(() => {
		vi.clearAllMocks();
		mockGetCreditBalance.mockReset().mockResolvedValue(null);
		handler.mockReset();
		unsubscribe = onPurchaseChanged(handler);
	});

	afterEach(() => {
		unsubscribe();
	});

	it("notifies the org owner after a new subscription purchase is written", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchasesByOrganizationId.mockResolvedValue([]);

		await processWebhookEvents(PROVIDER_ID, [makeSubscriptionEvent()]);

		expect(mockCreatePurchase).toHaveBeenCalled();
		expect(handler).toHaveBeenCalledExactlyOnceWith({
			organizationId: "org_123",
		});
	});

	it("notifies the stored owner after an existing purchase is updated", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			organizationId: "org_stored",
			userId: null,
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.canceled", metadata: {} }),
		]);

		expect(handler).toHaveBeenCalledExactlyOnceWith({
			organizationId: "org_stored",
		});
	});

	it("notifies the user owner after a one-time purchase is written", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue(null);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_hook",
				productId: "prod_456",
				metadata: { user_id: "user_123" },
			},
		]);

		expect(handler).toHaveBeenCalledExactlyOnceWith({ userId: "user_123" });
	});

	it("re-notifies on a deduplicated one-time redelivery so a failed handler converges", async () => {
		mockGetPurchaseByCheckoutEventId.mockResolvedValue({
			id: "purchase_1",
			userId: "user_123",
			organizationId: null,
		});

		await processWebhookEvents(PROVIDER_ID, [
			{
				type: "checkout.completed",
				eventId: "evt_hook",
				productId: "prod_456",
				metadata: { user_id: "user_123" },
			},
		]);

		expect(mockCreatePurchase).not.toHaveBeenCalled();
		expect(handler).toHaveBeenCalledExactlyOnceWith({ userId: "user_123" });
	});

	it("does not notify when no purchase was written", async () => {
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ subscriptionId: undefined }),
		]);

		expect(handler).not.toHaveBeenCalled();
	});

	it("propagates a handler failure so the provider retries", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			organizationId: "org_123",
			userId: null,
		});
		handler.mockRejectedValueOnce(new Error("store down"));

		await expect(
			processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({ type: "subscription.updated" }),
			]),
		).rejects.toThrow("1 webhook event(s) failed");
	});

	it("stops notifying after unsubscribe", async () => {
		unsubscribe();
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			organizationId: "org_123",
			userId: null,
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated" }),
		]);

		expect(handler).not.toHaveBeenCalled();
	});
});

describe("leaving SCHEDULED_CANCEL (resume)", () => {
	const PERIOD_END = new Date("2027-03-01T00:00:00.000Z");
	const getSubscriptionStatus = vi.fn();

	afterEach(() => {
		providers.byId = {};
	});

	beforeEach(() => {
		vi.clearAllMocks();
		getSubscriptionStatus.mockReset().mockResolvedValue("ACTIVE");
		providers.byId = {
			[PROVIDER_ID]: { id: PROVIDER_ID, getSubscriptionStatus },
		};
		mockGetCreditBalance.mockReset().mockResolvedValue(null);
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "SCHEDULED_CANCEL",
			currentPeriodEnd: new Date(PERIOD_END),
			organizationId: "org_123",
			userId: null,
		});
	});

	const writtenStatus = () => mockUpdatePurchase.mock.calls[0]?.[0]?.status;

	const samePeriodActivation = () =>
		processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.activated",
				status: "ACTIVE",
				currentPeriodEnd: new Date(PERIOD_END),
			}),
		]);

	it("a resume event reactivates a SCHEDULED_CANCEL row the provider reports ACTIVE", async () => {
		// Creem sends subscription.active when a scheduled cancel is resumed.
		await samePeriodActivation();
		expect(getSubscriptionStatus).toHaveBeenCalledWith("sub_123");
		expect(writtenStatus()).toBe("ACTIVE");
	});

	it("keeps SCHEDULED_CANCEL when the provider still reports SCHEDULED_CANCEL (redelivered activation)", async () => {
		getSubscriptionStatus.mockResolvedValue("SCHEDULED_CANCEL");
		await samePeriodActivation();
		expect(mockUpdatePurchase).toHaveBeenCalledOnce();
		expect(writtenStatus()).toBeUndefined();
	});

	it("keeps SCHEDULED_CANCEL when the status lookup fails", async () => {
		getSubscriptionStatus.mockRejectedValue(new Error("provider down"));
		await samePeriodActivation();
		expect(writtenStatus()).toBeUndefined();
	});

	it("keeps SCHEDULED_CANCEL when the provider has no status lookup or does not resolve", async () => {
		providers.byId = { [PROVIDER_ID]: { id: PROVIDER_ID } };
		await samePeriodActivation();
		expect(writtenStatus()).toBeUndefined();

		mockUpdatePurchase.mockClear();
		providers.byId = {};
		await samePeriodActivation();
		expect(writtenStatus()).toBeUndefined();
	});

	it("subscription.updated with ACTIVE reactivates it (Stripe, Polar)", async () => {
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated", status: "ACTIVE" }),
		]);
		expect(writtenStatus()).toBe("ACTIVE");
	});

	it("an activation with a different period end keeps SCHEDULED_CANCEL without asking the provider", async () => {
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.activated",
				status: "ACTIVE",
				currentPeriodEnd: new Date("2027-04-01T00:00:00.000Z"),
			}),
		]);
		expect(mockUpdatePurchase).toHaveBeenCalledOnce();
		expect(writtenStatus()).toBeUndefined();
		expect(getSubscriptionStatus).not.toHaveBeenCalled();
	});

	it("an activation without an explicit ACTIVE status keeps SCHEDULED_CANCEL", async () => {
		for (const status of [undefined, "TRIALING"] as const) {
			mockUpdatePurchase.mockClear();
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.activated",
					status,
					currentPeriodEnd: new Date(PERIOD_END),
				}),
			]);
			expect(writtenStatus(), String(status)).toBeUndefined();
		}
	});

	it("an activation without a period end keeps SCHEDULED_CANCEL", async () => {
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.activated",
				status: "ACTIVE",
			}),
		]);
		expect(writtenStatus()).toBeUndefined();
	});

	it("a renewal with the same period end keeps SCHEDULED_CANCEL", async () => {
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.renewed",
				status: "ACTIVE",
				currentPeriodEnd: new Date(PERIOD_END),
			}),
		]);
		expect(writtenStatus()).toBeUndefined();
	});

	it("a terminal row stays terminal on a same-period activation", async () => {
		// A redelivered activation: the provider reports the row canceled.
		getSubscriptionStatus.mockResolvedValue("CANCELED");
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "CANCELED",
			currentPeriodEnd: new Date(PERIOD_END),
			organizationId: "org_123",
			userId: null,
		});
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.activated",
				status: "ACTIVE",
				currentPeriodEnd: new Date(PERIOD_END),
			}),
		]);
		expect(writtenStatus()).toBeUndefined();
	});
});

describe("status guards for late or out-of-order events", () => {
	const STORED_PERIOD_END = new Date("2027-03-01T00:00:00.000Z");
	const FUTURE = new Date("2099-01-01T00:00:00.000Z");
	const getSubscriptionStatus = vi.fn();

	afterEach(() => {
		providers.byId = {};
	});

	beforeEach(() => {
		vi.clearAllMocks();
		getSubscriptionStatus.mockReset();
		providers.byId = {
			[PROVIDER_ID]: { id: PROVIDER_ID, getSubscriptionStatus },
		};
		mockGetCreditBalance.mockReset().mockResolvedValue(null);
	});

	const stored = (
		status: string,
		currentPeriodEnd?: Date,
		productId = "prod_123",
	) =>
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status,
			currentPeriodEnd: currentPeriodEnd ?? null,
			productId,
			organizationId: "org_123",
			userId: null,
		});

	const written = () => {
		const call = mockUpdatePurchase.mock.calls[0]?.[0];
		expect(call).toBeDefined();
		return call;
	};

	const writtenStatus = () => {
		const call = mockUpdatePurchase.mock.calls[0]?.[0];
		expect(call).toBeDefined();
		return call.status;
	};

	it("a canceled trial is CANCELED, even with a future period end (Creem)", async () => {
		stored("TRIALING");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.canceled",
				status: "CANCELED",
				currentPeriodEnd: FUTURE,
			}),
		]);
		expect(writtenStatus()).toBe("CANCELED");
	});

	it("a canceled paid subscription keeps its period (SCHEDULED_CANCEL)", async () => {
		stored("ACTIVE");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.canceled",
				status: "CANCELED",
				currentPeriodEnd: FUTURE,
			}),
		]);
		expect(writtenStatus()).toBe("SCHEDULED_CANCEL");
	});

	it.each(["CANCELED", "EXPIRED"] as const)(
		"a provider canceled webhook leaves a %s row CANCELED, never SCHEDULED_CANCEL",
		async (storedStatus) => {
			// e.g. a superseded row canceled locally, then the provider's
			// canceled webhook with a period end still in the future.
			stored(storedStatus);
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.canceled",
					status: "CANCELED",
					currentPeriodEnd: FUTURE,
				}),
			]);
			expect(writtenStatus()).toBe("CANCELED");
		},
	);

	it.each([
		["CANCELED", "subscription.past_due", "PAST_DUE", undefined],
		["CANCELED", "subscription.paused", "PAUSED", undefined],
		["CANCELED", "subscription.scheduled_cancel", "SCHEDULED_CANCEL", FUTURE],
		["EXPIRED", "subscription.past_due", "PAST_DUE", undefined],
		["EXPIRED", "subscription.scheduled_cancel", "SCHEDULED_CANCEL", FUTURE],
	] as const)(
		"a %s row stays terminal on %s",
		async (storedStatus, type, status, currentPeriodEnd) => {
			stored(storedStatus);
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({ type, status, currentPeriodEnd }),
			]);
			expect(writtenStatus()).toBeUndefined();
			expect(getSubscriptionStatus).not.toHaveBeenCalled();
		},
	);

	it.each(["ACTIVE", "TRIALING"] as const)(
		"subscription.updated moves PAST_DUE to %s when the provider confirms it",
		async (status) => {
			stored("PAST_DUE");
			getSubscriptionStatus.mockResolvedValue(status);
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({ type: "subscription.updated", status }),
			]);
			expect(getSubscriptionStatus).toHaveBeenCalledWith("sub_123");
			expect(writtenStatus()).toBe(status);
		},
	);

	it("subscription.updated keeps PAST_DUE when the provider still reports it", async () => {
		stored("PAST_DUE");
		getSubscriptionStatus.mockResolvedValue("PAST_DUE");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated", status: "ACTIVE" }),
		]);
		expect(writtenStatus()).toBeUndefined();
	});

	it("subscription.updated keeps PAST_DUE when the status lookup fails", async () => {
		stored("PAST_DUE");
		getSubscriptionStatus.mockRejectedValue(new Error("provider down"));
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated", status: "ACTIVE" }),
		]);
		expect(writtenStatus()).toBeUndefined();
	});

	it("a late past_due keeps a recovered ACTIVE row the provider reports ACTIVE (Stripe: invoice.paid before payment_failed)", async () => {
		stored("ACTIVE", STORED_PERIOD_END);
		getSubscriptionStatus.mockResolvedValue("ACTIVE");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.past_due",
				status: "PAST_DUE",
			}),
		]);
		expect(getSubscriptionStatus).toHaveBeenCalledWith("sub_123");
		expect(writtenStatus()).toBeUndefined();
	});

	it("a late subscription.updated past_due from an older period keeps a recovered ACTIVE row", async () => {
		stored("ACTIVE", STORED_PERIOD_END);
		getSubscriptionStatus.mockResolvedValue("ACTIVE");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.updated",
				status: "PAST_DUE",
				currentPeriodEnd: new Date("2027-02-01T00:00:00.000Z"),
			}),
		]);
		expect(writtenStatus()).toBeUndefined();
		// Nor does the older period end roll the stored one back.
		expect(mockUpdatePurchase.mock.calls[0]?.[0]).not.toHaveProperty(
			"currentPeriodEnd",
		);
	});

	it("past_due downgrades when the provider confirms it", async () => {
		stored("ACTIVE", STORED_PERIOD_END);
		getSubscriptionStatus.mockResolvedValue("PAST_DUE");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.past_due",
				status: "PAST_DUE",
			}),
		]);
		expect(writtenStatus()).toBe("PAST_DUE");
	});

	it("past_due downgrades only when the provider has no status lookup", async () => {
		stored("ACTIVE", STORED_PERIOD_END);
		providers.byId = { [PROVIDER_ID]: { id: PROVIDER_ID } };
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.past_due",
				status: "PAST_DUE",
			}),
		]);
		expect(writtenStatus()).toBe("PAST_DUE");
	});

	it.each([
		[
			"WebhookConfigError",
			() => new WebhookConfigError("CREEM_API_KEY is not set"),
		],
		["PaymentsDisabledError", () => new PaymentsDisabledError("payments off")],
	] as const)(
		"a provider configuration error (%s) counts as no lookup: past_due downgrades, no throw",
		async (_name, makeError) => {
			// E2E and misconfigured deployments have no API key — the error is
			// not transient, so redelivery would fail forever.
			stored("ACTIVE", STORED_PERIOD_END);
			getSubscriptionStatus.mockRejectedValue(makeError());
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.past_due",
					status: "PAST_DUE",
				}),
			]);
			expect(writtenStatus()).toBe("PAST_DUE");
		},
	);

	it("a configuration error still blocks a revival (no confirmation)", async () => {
		stored("EXPIRED");
		getSubscriptionStatus.mockRejectedValue(
			new WebhookConfigError("CREEM_API_KEY is not set"),
		);
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.renewed", status: "ACTIVE" }),
		]);
		expect(writtenStatus()).toBeUndefined();
	});

	it("a failed status lookup fails the delivery instead of downgrading (the provider redelivers)", async () => {
		stored("ACTIVE", STORED_PERIOD_END);
		getSubscriptionStatus.mockRejectedValue(new TypeError("fetch failed"));
		await expect(
			processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.past_due",
					status: "PAST_DUE",
				}),
			]),
		).rejects.toThrow("1 webhook event(s) failed");
		expect(mockUpdatePurchase).not.toHaveBeenCalled();
	});

	it("past_due for the stored period still asks the provider (a late one must not lock out a paying customer)", async () => {
		stored("ACTIVE", STORED_PERIOD_END);
		getSubscriptionStatus.mockResolvedValue("ACTIVE");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.past_due",
				status: "PAST_DUE",
				currentPeriodEnd: new Date(STORED_PERIOD_END),
			}),
		]);
		expect(getSubscriptionStatus).toHaveBeenCalledWith("sub_123");
		expect(writtenStatus()).toBeUndefined();
	});

	it.each(["TRIALING", "SCHEDULED_CANCEL"] as const)(
		"a late past_due keeps a %s row the provider still reports granting",
		async (status) => {
			stored(status, FUTURE);
			getSubscriptionStatus.mockResolvedValue(status);
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.past_due",
					status: "PAST_DUE",
				}),
			]);
			expect(writtenStatus()).toBeUndefined();
		},
	);

	it("past_due on a SCHEDULED_CANCEL row past its period downgrades without asking", async () => {
		stored("SCHEDULED_CANCEL", new Date("2020-01-01T00:00:00.000Z"));
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.past_due",
				status: "PAST_DUE",
			}),
		]);
		expect(getSubscriptionStatus).not.toHaveBeenCalled();
		expect(writtenStatus()).toBe("PAST_DUE");
	});

	// Cancelling an unpaid subscription must not hand out the rest of the
	// period for free: only a row that grants access keeps it.
	it.each(["PAST_DUE", "PAUSED", "INCOMPLETE"] as const)(
		"a canceled %s subscription is CANCELED, even with a future period end (Creem)",
		async (status) => {
			stored(status, FUTURE);
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.canceled",
					status: "CANCELED",
					currentPeriodEnd: FUTURE,
				}),
			]);
			expect(writtenStatus()).toBe("CANCELED");
		},
	);

	it("a revoked PAST_DUE Polar subscription is CANCELED (canceled with endsAt ahead)", async () => {
		stored("PAST_DUE", STORED_PERIOD_END);
		// Polar subscription.canceled without cancelAtPeriodEnd.
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.canceled",
				status: "CANCELED",
				currentPeriodEnd: FUTURE,
			}),
		]);
		expect(writtenStatus()).toBe("CANCELED");
	});

	it("a canceled SCHEDULED_CANCEL row inside its period keeps the period", async () => {
		stored("SCHEDULED_CANCEL", FUTURE);
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.canceled",
				status: "CANCELED",
				currentPeriodEnd: FUTURE,
			}),
		]);
		expect(writtenStatus()).toBe("SCHEDULED_CANCEL");
	});

	it.each(["PAST_DUE", "PAUSED"] as const)(
		"a scheduled cancel keeps an unpaid %s row as it is (Creem subscription.scheduled_cancel, Polar canceled at period end)",
		async (status) => {
			stored(status, FUTURE);
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.scheduled_cancel",
					status: "SCHEDULED_CANCEL",
					currentPeriodEnd: FUTURE,
				}),
			]);
			expect(writtenStatus()).toBeUndefined();
		},
	);

	it.each([
		["EXPIRED", "subscription.renewed"],
		["EXPIRED", "subscription.activated"],
		["CANCELED", "subscription.updated"],
	] as const)(
		"a %s row revives on %s when the provider confirms ACTIVE (Creem: a retried charge succeeded)",
		async (storedStatus, type) => {
			stored(storedStatus);
			getSubscriptionStatus.mockResolvedValue("ACTIVE");
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type,
					status: "ACTIVE",
					currentPeriodEnd: FUTURE,
				}),
			]);
			expect(getSubscriptionStatus).toHaveBeenCalledWith("sub_123");
			expect(writtenStatus()).toBe("ACTIVE");
		},
	);

	it("a superseded CANCELED row stays CANCELED on a late activation (the provider reports it canceled)", async () => {
		stored("CANCELED");
		getSubscriptionStatus.mockResolvedValue("CANCELED");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.updated", status: "ACTIVE" }),
		]);
		expect(writtenStatus()).toBeUndefined();
	});

	it("a terminal row stays terminal when the revival lookup fails", async () => {
		stored("EXPIRED");
		getSubscriptionStatus.mockRejectedValue(new Error("provider down"));
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ type: "subscription.renewed", status: "ACTIVE" }),
		]);
		expect(writtenStatus()).toBeUndefined();
	});

	it("an older period end never overwrites a newer one (Stripe invoice.paid after customer.subscription.updated)", async () => {
		stored("ACTIVE", STORED_PERIOD_END);
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.renewed",
				status: "ACTIVE",
				currentPeriodEnd: new Date("2027-02-01T00:00:00.000Z"),
			}),
		]);
		expect(written()).not.toHaveProperty("currentPeriodEnd");
	});

	it("a plan switch may move the period end back (yearly to monthly)", async () => {
		stored("ACTIVE", STORED_PERIOD_END, "prod_yearly");
		const monthly = new Date("2027-02-01T00:00:00.000Z");
		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.updated",
				status: "ACTIVE",
				productId: "prod_monthly",
				currentPeriodEnd: monthly,
			}),
		]);
		expect(written().currentPeriodEnd).toEqual(monthly);
	});
});

const leadershipDb = await import("@fuutu/db");
const leadershipCredits = (await import("../config")).CREDITS as Record<
	string,
	Record<string, unknown>
>;

describe("credits with several held plans — a subscription grants only the meters it leads", () => {
	const db = leadershipDb;
	const credits = leadershipCredits;
	const kitFree = structuredClone(credits.free ?? {});

	beforeEach(() => {
		vi.clearAllMocks();
		mockGetCreditBalance.mockReset().mockResolvedValue(null);
		mockGrantRecurringCredits.mockReset();
		mockResetRecurringCredits.mockReset();
		// The org holds the activating pro subscription; its free baseline
		// grants more api_calls (2M) than pro (50k) — free leads that meter.
		credits.free = { ...kitFree, api_calls: 2_000_000 };
		vi.mocked(db.getActiveSubscriptionForOrganization).mockResolvedValue({
			id: "purchase_1",
			subscriptionId: "sub_123",
			provider: PROVIDER_ID,
			status: "ACTIVE",
			productId: "test-pro-price",
			priceId: "test-pro-price",
			currentPeriodEnd: null,
			quantity: 1,
		} as never);
	});
	afterEach(() => {
		credits.free = kitFree;
		vi.mocked(db.getActiveSubscriptionForOrganization).mockReset();
	});

	it("activation grants the meters the subscription leads and skips one another plan leads", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
		mockGetPurchasesByOrganizationId.mockResolvedValue([]);
		mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({ productId: "test-pro-price" }),
		]);

		expect(mockGrantRecurringCredits).toHaveBeenCalledTimes(1);
		expect(mockGrantRecurringCredits).toHaveBeenCalledWith(
			expect.objectContaining({ meterKey: "ai_tokens", amount: 500_000 }),
		);
	});

	it("a per-seat grant follows the billed seats on activation and renewal", async () => {
		// 3,000 × 5 seats = 15,000 — above the free baseline (10,000), so pro leads.
		const kitPro = credits.pro ?? {};
		credits.pro = { ...kitPro, ai_tokens: { perSeat: 3_000 } };
		vi.mocked(db.getActiveSubscriptionForOrganization).mockResolvedValue({
			id: "purchase_1",
			subscriptionId: "sub_123",
			provider: PROVIDER_ID,
			status: "ACTIVE",
			productId: "test-pro-price",
			priceId: "test-pro-price",
			currentPeriodEnd: null,
			quantity: 5,
		} as never);
		try {
			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue(null);
			mockGetPurchasesByOrganizationId.mockResolvedValue([]);
			mockCreatePurchase.mockResolvedValue({ id: "purchase_1" });
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({ productId: "test-pro-price", units: 5 }),
			]);
			expect(mockGrantRecurringCredits).toHaveBeenCalledWith(
				expect.objectContaining({ meterKey: "ai_tokens", amount: 15_000 }),
			);

			mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
				id: "purchase_1",
				status: "ACTIVE",
				organizationId: "org_123",
			});
			await processWebhookEvents(PROVIDER_ID, [
				makeSubscriptionEvent({
					type: "subscription.renewed",
					productId: "test-pro-price",
					units: 5,
					currentPeriodEnd: new Date("2027-01-01"),
				}),
			]);
			expect(mockResetRecurringCredits).toHaveBeenCalledWith(
				expect.objectContaining({ newGranted: { ai_tokens: 15_000 } }),
			);
		} finally {
			credits.pro = kitPro;
		}
	});

	it("renewal resets only the led meters (a lazily granted meter keeps its period)", async () => {
		mockGetPurchaseByProviderSubscriptionId.mockResolvedValue({
			id: "purchase_1",
			status: "ACTIVE",
			organizationId: "org_123",
		});

		await processWebhookEvents(PROVIDER_ID, [
			makeSubscriptionEvent({
				type: "subscription.renewed",
				productId: "test-pro-price",
				currentPeriodEnd: new Date("2027-01-01"),
			}),
		]);

		expect(mockResetRecurringCredits).toHaveBeenCalledWith(
			expect.objectContaining({
				organizationId: "org_123",
				newGranted: { ai_tokens: 500_000 },
			}),
		);
		// pro leads ai_tokens (and its unlimited documents); free leads api_calls.
		const call = mockResetRecurringCredits.mock.calls[0]?.[0] as
			| { meterKeys: string[] }
			| undefined;
		const meterKeys = call?.meterKeys;
		expect(meterKeys).toContain("ai_tokens");
		expect(meterKeys).not.toContain("api_calls");
	});
});
