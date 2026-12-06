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

vi.mock("@fuutu/auth", () => ({
	auth: {
		api: {
			getFullOrganization: vi.fn(),
		},
	},
}));

const {
	getCreditEventsForMeter,
	getCreditEventsForOrganization,
	getCreditEventsForUser,
	getCreditPackagesForOrganization,
	getCreditPackagesForUser,
} = await import("@fuutu/db");
const { getCreditBalanceSummary } = await import("@fuutu/credits");
const { auth } = await import("@fuutu/auth");

// Kit suite: the credits module on — an app may ship config.features.credits off.
(await import("@fuutu/payments/config")).paymentsConfig.creditsEnabled = true;

const authenticatedContext = makeSession<Context>(makeUser());
const unauthenticatedContext = makeSession<Context>(null);

const orgFixture = {
	id: "12345678-1234-1234-8123-123456789abc",
	name: "Acme",
	slug: "acme",
	createdAt: new Date("2024-01-01"),
	members: [{ userId: "user-1", role: "owner", id: "member-1" }],
	invitations: [],
};

const foreignOrgFixture = {
	id: "87654321-4321-4321-9123-210fedcba987",
	name: "Foreign Corp",
	slug: "foreign",
	createdAt: new Date("2024-01-01"),
	members: [{ userId: "user-evil", role: "owner", id: "member-evil" }],
	invitations: [],
};

describe("credits.balance — IDOR protection", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getCreditBalanceSummary).mockResolvedValue([] as never);
	});

	it("returns balance for the current user when no organizationId", async () => {
		await call(creditsRouter.balance, {}, { context: authenticatedContext });

		expect(getCreditBalanceSummary).toHaveBeenCalledWith({
			userId: "user-1",
			organizationId: undefined,
		});
	});

	it("returns balance for an org when user is a member", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);

		await call(
			creditsRouter.balance,
			{ organizationId: "12345678-1234-1234-8123-123456789abc" },
			{ context: authenticatedContext },
		);

		expect(getCreditBalanceSummary).toHaveBeenCalledWith({
			userId: undefined,
			organizationId: "12345678-1234-1234-8123-123456789abc",
		});
	});

	it("rejects FORBIDDEN when user is not a member of the org", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			foreignOrgFixture as never,
		);

		await expect(
			call(
				creditsRouter.balance,
				{ organizationId: "87654321-4321-4321-9123-210fedcba987" },
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });

		expect(getCreditBalanceSummary).not.toHaveBeenCalled();
	});

	it("rejects FORBIDDEN when org does not exist", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(null as never);

		await expect(
			call(
				creditsRouter.balance,
				{ organizationId: "99999999-9999-1999-9123-999999999999" },
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "NOT_FOUND" });

		expect(getCreditBalanceSummary).not.toHaveBeenCalled();
	});

	it("throws UNAUTHORIZED when unauthenticated", async () => {
		await expect(
			call(creditsRouter.balance, {}, { context: unauthenticatedContext }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
	});
});

describe("credits.history — IDOR protection", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getCreditEventsForUser).mockResolvedValue([] as never);
		vi.mocked(getCreditEventsForOrganization).mockResolvedValue([] as never);
		vi.mocked(getCreditEventsForMeter).mockResolvedValue([] as never);
	});

	it("filters events by meterKey for the current user", async () => {
		await call(
			creditsRouter.history,
			{ meterKey: "ai.tokens" },
			{ context: authenticatedContext },
		);

		expect(getCreditEventsForMeter).toHaveBeenCalledWith({
			userId: "user-1",
			organizationId: undefined,
			meterKey: "ai.tokens",
			limit: 50,
		});
		expect(getCreditEventsForUser).not.toHaveBeenCalled();
		expect(getCreditEventsForOrganization).not.toHaveBeenCalled();
	});

	it("filters events by meterKey for an org when user is a member", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);

		await call(
			creditsRouter.history,
			{
				organizationId: "12345678-1234-1234-8123-123456789abc",
				meterKey: "ai.tokens",
				limit: 10,
			},
			{ context: authenticatedContext },
		);

		expect(getCreditEventsForMeter).toHaveBeenCalledWith({
			userId: undefined,
			organizationId: "12345678-1234-1234-8123-123456789abc",
			meterKey: "ai.tokens",
			limit: 10,
		});
		expect(getCreditEventsForOrganization).not.toHaveBeenCalled();
		expect(getCreditEventsForUser).not.toHaveBeenCalled();
	});

	it("returns events for the current user when no organizationId", async () => {
		await call(creditsRouter.history, {}, { context: authenticatedContext });

		expect(getCreditEventsForUser).toHaveBeenCalledWith("user-1", 50);
		expect(getCreditEventsForOrganization).not.toHaveBeenCalled();
	});

	it("returns events for an org when user is a member", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);

		await call(
			creditsRouter.history,
			{ organizationId: "12345678-1234-1234-8123-123456789abc" },
			{ context: authenticatedContext },
		);

		// The owner manages the org's credits: every event, no actor filter.
		expect(getCreditEventsForOrganization).toHaveBeenCalledWith(
			"12345678-1234-1234-8123-123456789abc",
			50,
			{},
		);
		expect(getCreditEventsForUser).not.toHaveBeenCalled();
	});

	it("rejects FORBIDDEN when user is not a member of the org", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			foreignOrgFixture as never,
		);

		await expect(
			call(
				creditsRouter.history,
				{
					organizationId: "87654321-4321-4321-9123-210fedcba987",
					meterKey: "ai.tokens",
				},
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });

		expect(getCreditEventsForMeter).not.toHaveBeenCalled();
		expect(getCreditEventsForOrganization).not.toHaveBeenCalled();
		expect(getCreditEventsForUser).not.toHaveBeenCalled();
	});

	it("rejects FORBIDDEN when org does not exist", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(null as never);

		await expect(
			call(
				creditsRouter.history,
				{
					organizationId: "99999999-9999-1999-9123-999999999999",
					meterKey: "ai.tokens",
				},
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "NOT_FOUND" });

		expect(getCreditEventsForMeter).not.toHaveBeenCalled();
		expect(getCreditEventsForOrganization).not.toHaveBeenCalled();
		expect(getCreditEventsForUser).not.toHaveBeenCalled();
	});

	it("refuses a plain member the org's events, also filtered by meter", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue({
			...orgFixture,
			members: [{ userId: "user-1", role: "member", id: "member-1" }],
		} as never);

		// Members never read the org's credits (owner decision 2026-12-06);
		// the own-events scope for reading roles: credits-member-scope.test.ts.
		await expect(
			call(
				creditsRouter.history,
				{
					organizationId: "12345678-1234-1234-8123-123456789abc",
					meterKey: "ai.tokens",
				},
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(getCreditEventsForMeter).not.toHaveBeenCalled();
		expect(getCreditEventsForOrganization).not.toHaveBeenCalled();
		expect(getCreditEventsForUser).not.toHaveBeenCalled();
	});

	it("throws UNAUTHORIZED when unauthenticated", async () => {
		await expect(
			call(creditsRouter.history, {}, { context: unauthenticatedContext }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
	});
});

describe("credits.packages — IDOR protection", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getCreditPackagesForUser).mockResolvedValue([] as never);
		vi.mocked(getCreditPackagesForOrganization).mockResolvedValue([] as never);
	});

	it("returns packages for the current user when no organizationId", async () => {
		await call(creditsRouter.packages, {}, { context: authenticatedContext });

		expect(getCreditPackagesForUser).toHaveBeenCalledWith("user-1");
		expect(getCreditPackagesForOrganization).not.toHaveBeenCalled();
	});

	it("returns packages for an org when user is a member", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);

		await call(
			creditsRouter.packages,
			{ organizationId: "12345678-1234-1234-8123-123456789abc" },
			{ context: authenticatedContext },
		);

		expect(getCreditPackagesForOrganization).toHaveBeenCalledWith(
			"12345678-1234-1234-8123-123456789abc",
		);
		expect(getCreditPackagesForUser).not.toHaveBeenCalled();
	});

	it("rejects FORBIDDEN when user is not a member of the org", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			foreignOrgFixture as never,
		);

		await expect(
			call(
				creditsRouter.packages,
				{ organizationId: "87654321-4321-4321-9123-210fedcba987" },
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });

		expect(getCreditPackagesForOrganization).not.toHaveBeenCalled();
		expect(getCreditPackagesForUser).not.toHaveBeenCalled();
	});

	it("rejects FORBIDDEN when org does not exist", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(null as never);

		await expect(
			call(
				creditsRouter.packages,
				{ organizationId: "99999999-9999-1999-9123-999999999999" },
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "NOT_FOUND" });

		expect(getCreditPackagesForOrganization).not.toHaveBeenCalled();
	});

	it("throws UNAUTHORIZED when unauthenticated", async () => {
		await expect(
			call(creditsRouter.packages, {}, { context: unauthenticatedContext }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
	});
});
