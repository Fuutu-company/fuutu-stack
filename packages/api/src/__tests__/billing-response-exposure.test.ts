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

// A plain member reads no org credits (owner decision 2026-12-06); a
// custom role that reads them without managing them — `reader` — sees
// only its own actor. Literal permission string: importing rbac in this
// factory would load the module being mocked.
vi.mock("../../../rbac/src/app-org-roles", () => ({
	appOrgRoles: { reader: { base: "member", grants: ["view:credit"] } },
}));
vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	getPlanSubscription: mocks.getPlanSubscription,
	getProviderPlanSubscription: mocks.getPlanSubscription,
}));
vi.mock("@fuutu/db", () => ({
	getCreditEventsForMeter: vi.fn(),
	getCreditEventsForOrganization: mocks.getCreditEventsForOrganization,
	getCreditEventsForUser: mocks.getCreditEventsForUser,
	getCreditPackageLabels: vi.fn().mockResolvedValue([]),
	getCreditPackagesForOrganization: vi.fn(),
	getCreditPackagesForUser: mocks.getCreditPackagesForUser,
}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: vi.fn() } },
}));

const { paymentsConfig } = await import("@fuutu/payments/config");
paymentsConfig.creditsEnabled = true;
const { auth } = await import("@fuutu/auth");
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

describe("credits.history — actors in an organization", () => {
	const ORG = "12345678-1234-1234-8123-123456789abc";
	const events = [
		{ id: "own", actorUserId: "user-1" },
		{ id: "other", actorUserId: "user-2" },
	].map((e) => ({
		...e,
		userId: null,
		organizationId: ORG,
		meterKey: "ai_tokens",
		amount: 5,
		source: "recurring",
		packageId: null,
		reason: "ai_chat_message",
		metadata: null,
		idempotencyKey: null,
		createdAt: new Date(),
	}));
	const asRole = async (role: string) => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue({
			id: ORG,
			name: "Acme",
			slug: "acme",
			createdAt: new Date(),
			members: [
				{ id: "m1", userId: "user-1", role },
				{ id: "m2", userId: "user-2", role: "member" },
			],
			invitations: [],
		} as never);
		mocks.getCreditEventsForOrganization.mockResolvedValue(events);
		return (
			await call(creditsRouter.history, { organizationId: ORG }, { context })
		).events.map((e) => e.actorUserId);
	};
	const kitVisibility = paymentsConfig.memberUsageVisibility;

	it("a reading role sees only their own actor", async () => {
		expect(await asRole("reader")).toEqual(["user-1", null]);
	});

	it("a plain member reads no org credit history", async () => {
		await expect(asRole("member")).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
	});

	it("an org admin sees every actor under orgAdmins visibility", async () => {
		paymentsConfig.memberUsageVisibility = "orgAdmins";
		expect(await asRole("admin")).toEqual(["user-1", "user-2"]);
	});

	it("under self or off, even an org admin sees only their own actor", async () => {
		for (const visibility of ["self", "off"] as const) {
			paymentsConfig.memberUsageVisibility = visibility;
			expect(await asRole("admin")).toEqual(["user-1", null]);
		}
		paymentsConfig.memberUsageVisibility = kitVisibility;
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
				category: "support",
				customerNote: "Sorry for the outage",
				revokedAt: null,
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
				// Manual grants: why and the note meant for the customer.
				category: "support",
				customerNote: "Sorry for the outage",
				revokedAt: null,
				createdAt: new Date("2026-12-01T00:00:00Z"),
			},
		]);
	});
});
