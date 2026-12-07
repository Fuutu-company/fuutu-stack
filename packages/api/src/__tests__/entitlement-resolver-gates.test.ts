import type { Entitlement } from "@fuutu/payments";
import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";
import { pinCreateScopeGates } from "./create-scope-gates";

// Kit suite: outgoing webhooks on — an app may ship config.features.webhooks off.
vi.mock("@fuutu/config", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@fuutu/config")>();
	return {
		...actual,
		config: {
			...actual.config,
			features: { ...actual.config.features, webhooks: true },
		},
	};
});

// A fixed plan catalog, so the tests stay meaningful when an app replaces its PLANS.
vi.mock("@fuutu/payments/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments/config")>()),
	...(await import("@fuutu/test-utils")).planCatalogFixture,
}));

// A registered resolver must drive every plan/limit gate: the DB says "pro", the resolver otherwise.
vi.mock("@fuutu/db", () => ({
	createWebhookWithinLimit: vi.fn(),
	countWebhooks: vi.fn().mockResolvedValue(0),
	createApiKeyWithinLimit: vi.fn(),
	countApiKeys: vi.fn().mockResolvedValue(0),
	countOrgApiKeys: vi.fn().mockResolvedValue(0),
	getActiveSubscriptionForOrganization: vi.fn(),
	getActiveSubscriptionsForOwner: vi.fn(async () => []),
	getActiveSubscriptionForUser: vi.fn(),
}));

vi.mock("@fuutu/payments/config.server", () => ({
	getPlanIdForProductId: vi.fn().mockReturnValue("pro"),
	getOneTimePlanPriceIds: vi.fn(() => []),
}));

vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: vi.fn() } },
}));

vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));

const {
	createWebhookWithinLimit,
	createApiKeyWithinLimit,
	countOrgApiKeys,
	getActiveSubscriptionForOrganization,
	getActiveSubscriptionForUser,
} = await import("@fuutu/db");
const { auth } = await import("@fuutu/auth");
const { registerEntitlementResolver } = await import("@fuutu/payments");
const { webhooksRouter } = await import("../modules/webhooks/router");
const { apiKeysRouter } = await import("../modules/api-keys/router");

const context = makeSession<Context>(makeUser());

function freeEntitlement(
	scope: Entitlement["scope"],
	ownerId: string,
	apiKeys: Entitlement["limits"]["apiKeys"] = 2,
): Entitlement {
	return {
		scope,
		ownerId,
		planId: "free",
		tier: "free",
		features: [],
		limits: {
			organizations: 1,
			membersPerOrg: 5,
			apiKeys,
			webhooks: false,
			storageMb: 500,
			auditLogDays: false,
		},
		seatsTotal: 5,
	};
}

const createWebhook = () =>
	call(
		webhooksRouter.create,
		{
			organizationId: "org-1",
			url: "https://example.com/webhook",
			events: ["invoice.paid"],
		},
		{ context },
	);

pinCreateScopeGates();

describe("oRPC gates honour the registered entitlement resolver", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue({
			id: "org-1",
			members: [{ userId: "user-1", role: "owner", id: "member-1" }],
		} as never);
		vi.mocked(getActiveSubscriptionForOrganization).mockResolvedValue({
			productId: "price_pro",
			status: "ACTIVE",
		} as never);
		vi.mocked(getActiveSubscriptionForUser).mockResolvedValue({
			productId: "price_pro",
			status: "ACTIVE",
		} as never);
		vi.mocked(createWebhookWithinLimit).mockResolvedValue({
			id: "wh-1",
		} as never);
		vi.mocked(createApiKeyWithinLimit).mockResolvedValue({
			id: "key-1",
		} as never);
	});

	afterEach(() => {
		registerEntitlementResolver(null);
	});

	it("without a resolver a pro org creates webhooks under the pro cap", async () => {
		await createWebhook();
		expect(createWebhookWithinLimit).toHaveBeenCalledWith(
			expect.objectContaining({ max: 10 }),
		);
	});

	it("an org resolver that downgrades to free blocks webhooks.create", async () => {
		registerEntitlementResolver({
			org: async (id) => freeEntitlement("organization", id),
		});
		await expect(createWebhook()).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "This feature requires a higher plan",
		});
		expect(createWebhookWithinLimit).not.toHaveBeenCalled();
	});

	it("an org resolver's api-key limit applies to the pre-flight gate", async () => {
		registerEntitlementResolver({
			org: async (id) => freeEntitlement("organization", id),
		});
		vi.mocked(countOrgApiKeys).mockResolvedValue(2);
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "ci", organizationId: "org-1" },
				{ context },
			),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "Limit exceeded (2/2)",
		});
		expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
	});

	it("an org resolver's api-key limit applies to the race-safe create", async () => {
		registerEntitlementResolver({
			org: async (id) => freeEntitlement("organization", id, 3),
		});
		await call(
			apiKeysRouter.create,
			{ name: "ci", organizationId: "org-1" },
			{ context },
		);
		expect(createApiKeyWithinLimit).toHaveBeenCalledWith(
			expect.objectContaining({ organizationId: "org-1", max: 3 }),
		);
	});

	it("a user resolver's api-key limit applies to personal keys", async () => {
		registerEntitlementResolver({
			user: async (id) => freeEntitlement("user", id, 1),
		});
		await call(apiKeysRouter.create, { name: "personal" }, { context });
		expect(createApiKeyWithinLimit).toHaveBeenCalledWith(
			expect.objectContaining({ organizationId: null, max: 1 }),
		);
	});
});
