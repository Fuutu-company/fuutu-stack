import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * Customer billing endpoints return explicit views, never raw rows:
 * purchase metadata (checkout details, support notes, admin ids), the
 * provider customer id and credit-event metadata stay on the server.
 */

const mocks = vi.hoisted(() => ({
	getPlanSubscription: vi.fn(),
	getCreditEventsForUser: vi.fn(),
	getCreditEventsForOrganization: vi.fn(),
	getCreditPackagesForUser: vi.fn(),
}));

vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	getPlanSubscription: mocks.getPlanSubscription,
}));
vi.mock("@fuutu/db", () => ({
	getCreditEventsForMeter: vi.fn(),
	getCreditEventsForOrganization: mocks.getCreditEventsForOrganization,
	getCreditEventsForUser: mocks.getCreditEventsForUser,
	getCreditPackagesForOrganization: vi.fn(),
	getCreditPackagesForUser: mocks.getCreditPackagesForUser,
}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: vi.fn() } },
}));

(await import("@fuutu/payments/config")).paymentsConfig.creditsEnabled = true;
const { subscriptionsRouter } = await import(
	"../modules/payments/subscriptions/router"
);
const { creditsRouter } = await import("../modules/credits/router");

const context = makeSession<Context>(makeUser());

const purchase = {
	id: "pur-1",
	type: "SUBSCRIPTION",
	status: "ACTIVE",
	provider: "creem",
	priceId: "price_pro",
	productId: "price_pro",
	subscriptionId: "sub_1",
	customerId: "cus_secret",
	quantity: 2,
	currentPeriodEnd: new Date("2027-01-01T00:00:00Z"),
	userId: "user-1",
	organizationId: null,
	metadata: { checkoutUserId: "user-9", note: "internal" },
	checkoutEventId: "evt_1",
	createdAt: new Date("2026-12-01T00:00:00Z"),
	updatedAt: new Date("2026-12-01T00:00:00Z"),
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.getPlanSubscription.mockResolvedValue(purchase);
});

describe("payments.subscription — explicit view", () => {
	it.each([
		["status", () => subscriptionsRouter.status],
		["active", () => subscriptionsRouter.active],
	])(
		"%s never returns metadata, customerId or the event id",
		async (_n, route) => {
			const result = (await call(route() as never, {}, { context })) as Record<
				string,
				unknown
			>;
			const sub = (
				"subscription" in result ? result.subscription : result
			) as Record<string, unknown>;
			expect(sub).toMatchObject({ id: "pur-1", status: "ACTIVE", quantity: 2 });
			expect(sub).not.toHaveProperty("metadata");
			expect(sub).not.toHaveProperty("customerId");
			expect(sub).not.toHaveProperty("checkoutEventId");
		},
	);
});

describe("credits.history — explicit view", () => {
	it("drops event metadata and names only the caller as actor", async () => {
		const base = {
			userId: null,
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 10,
			source: "recurring",
			packageId: null,
			reason: "ai_chat_message",
			idempotencyKey: "req-1",
			createdAt: new Date(),
		};
		mocks.getCreditEventsForUser.mockResolvedValue([
			{ ...base, id: "own", actorUserId: "user-1", metadata: { x: 1 } },
			{ ...base, id: "other", actorUserId: "user-2", metadata: { y: 2 } },
		]);
		const { events } = await call(creditsRouter.history, {}, { context });
		expect(events[0]).toMatchObject({ id: "own", actorUserId: "user-1" });
		expect(events[1]).toMatchObject({ id: "other", actorUserId: null });
		for (const event of events) {
			expect(event).not.toHaveProperty("metadata");
			expect(event).not.toHaveProperty("idempotencyKey");
		}
	});
});

describe("credits.packages — explicit view", () => {
	it("returns the package counters, never owner or purchase ids", async () => {
		mocks.getCreditPackagesForUser.mockResolvedValue([
			{
				id: "pkg-1",
				userId: "user-1",
				organizationId: null,
				meterKey: "ai_tokens",
				amount: 500,
				consumed: 120,
				expiresAt: null,
				purchaseId: "pur-9",
				priority: 10,
				createdAt: new Date("2026-12-01T00:00:00Z"),
				updatedAt: new Date("2026-12-01T00:00:00Z"),
			},
		]);
		const { packages } = await call(creditsRouter.packages, {}, { context });
		expect(packages).toEqual([
			{
				id: "pkg-1",
				meterKey: "ai_tokens",
				amount: 500,
				consumed: 120,
				expiresAt: null,
				createdAt: new Date("2026-12-01T00:00:00Z"),
			},
		]);
	});
});
