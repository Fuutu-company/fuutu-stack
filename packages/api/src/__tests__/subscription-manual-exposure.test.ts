import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * Regression (security): with a plan support assigned by hand as the
 * newest subscription, `payments.subscription.status` returned that raw
 * row — `metadata.manual` with admin ids and the internal reason — to any
 * member with PAYMENT.VIEW, and the billing portal answered NOT_FOUND
 * although a provider subscription existed.
 */

const mocks = vi.hoisted(() => ({
	newest: vi.fn(),
	all: vi.fn(),
	portal: vi.fn(),
}));

vi.mock("@fuutu/db", () => ({
	getActiveSubscriptionForUser: mocks.newest,
	getActiveSubscriptionForOrganization: mocks.newest,
	getActiveSubscriptionsForOwner: mocks.all,
	getOrganizationById: vi.fn(),
}));
vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	resolvePaymentProvider: () => ({ createCustomerPortalLink: mocks.portal }),
}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: vi.fn() } },
}));

const { subscriptionsRouter } = await import(
	"../modules/payments/subscriptions/router"
);
const { createBillingPortal } = await import(
	"../modules/payments/procedures/create-billing-portal"
);

const context = makeSession<Context>(makeUser());
const row = (extra: Record<string, unknown>) => ({
	type: "SUBSCRIPTION",
	status: "ACTIVE",
	subscriptionId: "sub",
	quantity: 1,
	currentPeriodEnd: null,
	userId: "user-1",
	organizationId: null,
	checkoutEventId: null,
	createdAt: new Date(),
	updatedAt: new Date(),
	...extra,
});
const manual = row({
	id: "manual-1",
	provider: "manual",
	priceId: "manual:pro",
	productId: null,
	customerId: null,
	metadata: {
		manual: {
			assignedById: "admin-1",
			reason: "Partner deal #42",
			lastChangedById: "admin-2",
			lastReason: "extended",
		},
	},
});
const creem = row({
	id: "creem-1",
	provider: "creem",
	priceId: "price_pro",
	productId: "price_pro",
	customerId: "cus_1",
	metadata: null,
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.newest.mockResolvedValue(manual);
	mocks.all.mockResolvedValue([manual, creem]);
	mocks.portal.mockResolvedValue({ url: "https://portal.test" });
});

describe("a manual plan as the newest subscription", () => {
	it.each([
		["status", () => subscriptionsRouter.status],
		["active", () => subscriptionsRouter.active],
	])(
		"%s returns the provider subscription and nothing of the manual row",
		async (_n, route) => {
			const result = await call(route() as never, {}, { context });
			const json = JSON.stringify(result);
			expect(json).toContain("creem-1");
			for (const secret of ["manual-1", "admin-1", "Partner deal", "admin-2"]) {
				expect(json).not.toContain(secret);
			}
		},
	);

	it("the billing portal opens for the provider subscription", async () => {
		await call(createBillingPortal, {}, { context });
		expect(mocks.portal).toHaveBeenCalledWith(
			expect.objectContaining({ customerId: "cus_1" }),
		);
	});
});
