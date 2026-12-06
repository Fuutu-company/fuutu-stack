import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";
import { creditsRouter } from "../modules/credits/router";

vi.mock("@fuutu/db", () => ({
	getCreditEventsForMeter: vi.fn().mockResolvedValue([]),
	getCreditEventsForOrganization: vi.fn().mockResolvedValue([]),
	getCreditEventsForUser: vi.fn().mockResolvedValue([]),
	getCreditPackageLabels: vi.fn().mockResolvedValue([]),
	getCreditPackagesForOrganization: vi.fn(),
	getCreditPackagesForUser: vi.fn(),
	// ensurePlanCredits runs before the balance read — free owner, no grant due.
	getActiveSubscriptionForUser: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionForOrganization: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionsForOwner: vi.fn().mockResolvedValue([]),
	getActiveOneTimePlanPurchase: vi.fn().mockResolvedValue(null),
	ensurePlanRecurringCreditsTx: vi.fn().mockResolvedValue(false),
	getCreditManagingSubscriptionsForOwner: vi.fn().mockResolvedValue([]),
	getOrganizationOwnerUserId: vi.fn().mockResolvedValue(null),
}));

vi.mock("@fuutu/credits", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/credits")>()),
	getCreditBalanceSummary: vi.fn(),
}));

// A plain member holds no CREDIT permission (owner decision 2026-12-06).
// The own-events-only scope still serves a custom role that reads credits
// without managing them — `reader` here. Literal permission string:
// importing rbac in this factory would load the module being mocked.
vi.mock("../../../rbac/src/app-org-roles", () => ({
	appOrgRoles: { reader: { base: "member", grants: ["view:credit"] } },
}));

vi.mock("@fuutu/auth", () => ({
	auth: {
		api: {
			getFullOrganization: vi.fn(),
		},
	},
}));

const { getCreditEventsForMeter, getCreditEventsForOrganization } =
	await import("@fuutu/db");
const { getCreditBalanceSummary } = await import("@fuutu/credits");
const { auth } = await import("@fuutu/auth");

// Kit suite: the credits module on — an app may ship config.features.credits off.
(await import("@fuutu/payments/config")).paymentsConfig.creditsEnabled = true;

const context = makeSession<Context>(makeUser());
const ORG_ID = "12345678-1234-1234-8123-123456789abc";

const orgWith = (role: string) => ({
	id: ORG_ID,
	name: "Acme",
	slug: "acme",
	createdAt: new Date("2024-01-01"),
	members: [{ userId: "user-1", role, id: "member-1" }],
	invitations: [],
});

/**
 * A role that reads the org's credits without managing them sees its own
 * credit events only — no history of other members — while those who
 * manage the org's credits (CREDIT.UPDATE or the credits settings
 * section) see every event. A plain member reads none.
 */
describe("credits.history — scope by role", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getCreditEventsForOrganization).mockResolvedValue([] as never);
		vi.mocked(getCreditEventsForMeter).mockResolvedValue([] as never);
	});

	it("a plain member is refused", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("member") as never,
		);
		await expect(
			call(creditsRouter.history, { organizationId: ORG_ID }, { context }),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "Insufficient permissions",
		});
		expect(getCreditEventsForOrganization).not.toHaveBeenCalled();
	});

	it("a reading role gets only the events they caused", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("reader") as never,
		);
		await call(creditsRouter.history, { organizationId: ORG_ID }, { context });
		expect(getCreditEventsForOrganization).toHaveBeenCalledWith(ORG_ID, 50, {
			actorUserId: "user-1",
		});
	});

	it("a reading role's meter filter is scoped to them too", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("reader") as never,
		);
		await call(
			creditsRouter.history,
			{ organizationId: ORG_ID, meterKey: "ai.tokens" },
			{ context },
		);
		expect(getCreditEventsForMeter).toHaveBeenCalledWith({
			userId: undefined,
			organizationId: ORG_ID,
			meterKey: "ai.tokens",
			limit: 50,
			actorUserId: "user-1",
		});
	});

	it("an admin gets every org event", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin") as never,
		);
		await call(creditsRouter.history, { organizationId: ORG_ID }, { context });
		expect(getCreditEventsForOrganization).toHaveBeenCalledWith(ORG_ID, 50, {});
	});
});

describe("credits.balance — who reads the org's balance", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getCreditBalanceSummary).mockResolvedValue([
			{ meterKey: "ai.tokens" },
		] as never);
	});

	it("a plain member is refused; a reading role and an admin get it", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("member") as never,
		);
		await expect(
			call(creditsRouter.balance, { organizationId: ORG_ID }, { context }),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "Insufficient permissions",
		});
		for (const role of ["reader", "admin"]) {
			vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
				orgWith(role) as never,
			);
			const result = await call(
				creditsRouter.balance,
				{ organizationId: ORG_ID },
				{ context },
			);
			expect(result.balances, role).toHaveLength(1);
		}
	});
});
