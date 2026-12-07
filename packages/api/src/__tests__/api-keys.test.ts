import { authConfig } from "@fuutu/auth/config";
import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiConfig } from "../config";
import type { Context } from "../context";
import { apiKeysRouter } from "../modules/api-keys/router";
import { pinCreateScopeGates } from "./create-scope-gates";

// A fixed plan catalog, so the tests stay meaningful when an app replaces its PLANS.
vi.mock("@fuutu/payments/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments/config")>()),
	...(await import("@fuutu/test-utils")).planCatalogFixture,
}));

vi.mock("@fuutu/db", () => ({
	createApiKeyWithinLimit: vi.fn(),
	listApiKeys: vi.fn(),
	listOrgApiKeys: vi.fn(),
	countApiKeys: vi.fn(),
	countOrgApiKeys: vi.fn(),
	revokeApiKey: vi.fn(),
	deleteApiKey: vi.fn(),
	getApiKey: vi.fn(),
	getOrganizationWithMembers: vi.fn(),
	getActiveSubscriptionForUser: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionForOrganization: vi.fn().mockResolvedValue(null),
}));

vi.mock("@fuutu/auth", () => ({
	auth: {
		api: {
			getFullOrganization: vi.fn(),
		},
	},
}));

vi.mock("@fuutu/ai", () => ({
	resolveAIProvider: vi.fn(),
}));

// A plain org member holds no API_KEY permission; the non-manager rules (own keys only)
// still apply to a custom role that uses org keys without managing them (`keyholder`).
// Literal permission strings: importing rbac in this factory would load the mocked module.
vi.mock("../../../rbac/src/app-org-roles", () => ({
	appOrgRoles: {
		keyholder: {
			base: "member",
			grants: ["view:api-key", "create:api-key", "update:api-key"],
		},
	},
}));

const {
	createApiKeyWithinLimit,
	listApiKeys,
	listOrgApiKeys,
	countApiKeys,
	countOrgApiKeys,
	revokeApiKey,
	deleteApiKey,
	getApiKey,
	getOrganizationWithMembers,
} = await import("@fuutu/db");
const { auth } = await import("@fuutu/auth");

const authenticatedContext = makeSession<Context>(makeUser());
const unauthenticatedContext = makeSession<Context>(null);

const orgFixture = {
	id: "org-1",
	name: "Acme",
	slug: "acme",
	createdAt: new Date("2024-01-01"),
	members: [
		{ userId: "user-1", role: "owner", id: "member-1" },
		{ userId: "user-2", role: "keyholder", id: "member-2" },
	],
	invitations: [],
};

const memberContext = makeSession<Context>(
	makeUser({ id: "user-2", role: "user" }),
);
const formerMemberContext = makeSession<Context>(
	makeUser({ id: "user-3", role: "user" }),
);

// A plain member holds no API_KEY permission, but keys they created earlier stay theirs to end.
const plainMemberContext = makeSession<Context>(
	makeUser({ id: "user-4", role: "user" }),
);
const orgWithPlainMember = {
	...orgFixture,
	members: [
		...orgFixture.members,
		{ userId: "user-4", role: "member", id: "member-4" },
	],
};

const KEY_ID = "00000000-0000-4000-8000-000000000001";
const KEY_ID_404 = "00000000-0000-4000-8000-000000000404";

pinCreateScopeGates();

describe("apiKeys.create", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);
		vi.mocked(createApiKeyWithinLimit).mockResolvedValue({
			id: KEY_ID,
			key: "futu_sk_abc123",
			prefix: "futu_sk_abc...",
		});
		vi.mocked(countApiKeys).mockResolvedValue(0);
		vi.mocked(countOrgApiKeys).mockResolvedValue(0);
	});

	it("creates an API key and returns the plaintext key once", async () => {
		const result = await call(
			apiKeysRouter.create,
			{ name: "My Key" },
			{ context: authenticatedContext },
		);

		expect(createApiKeyWithinLimit).toHaveBeenCalledWith({
			userId: "user-1",
			name: "My Key",
			organizationId: null,
			expiresAt: null,
			max: 2, // free plan apiKeys limit
		});
		expect(result).toEqual({
			id: KEY_ID,
			key: "futu_sk_abc123",
			prefix: "futu_sk_abc...",
		});
	});

	it.each([false, null])(
		"refuses a key while the email is unverified (%s)",
		async (emailVerified) => {
			const unverified = makeSession<Context>(makeUser({ emailVerified }));
			await expect(
				call(apiKeysRouter.create, { name: "K" }, { context: unverified }),
			).rejects.toMatchObject({
				code: "FORBIDDEN",
				data: { code: "EMAIL_NOT_VERIFIED" },
			});
			expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
		},
	);

	it("refuses a key from a session signed in longer ago than freshSessionMaxAge", async () => {
		// A stolen cookie (sessions last 30 days) must not mint a credential
		// that outlives the session and a password reset.
		const stale = makeSession<Context>(makeUser()) as Context & {
			session: { session: { createdAt: Date } };
		};
		stale.session.session.createdAt = new Date(
			Date.now() - (authConfig.session.freshSessionMaxAge + 60) * 1000,
		);
		await expect(
			call(apiKeysRouter.create, { name: "K" }, { context: stale }),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			data: { code: "SESSION_NOT_FRESH" },
		});
		expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
	});

	it("allows a key right after signing in", async () => {
		const fresh = makeSession<Context>(makeUser()) as Context & {
			session: { session: { createdAt: Date } };
		};
		fresh.session.session.createdAt = new Date(Date.now() - 60_000);
		await expect(
			call(apiKeysRouter.create, { name: "K" }, { context: fresh }),
		).resolves.toMatchObject({ id: KEY_ID });
	});

	it("passes organizationId and expiresAt when provided", async () => {
		const expiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
		await call(
			apiKeysRouter.create,
			{ name: "Org Key", organizationId: "org-1", expiresAt: expiry },
			{ context: authenticatedContext },
		);

		expect(createApiKeyWithinLimit).toHaveBeenCalledWith({
			userId: "user-1",
			name: "Org Key",
			organizationId: "org-1",
			expiresAt: expiry,
			max: 2,
		});
	});

	describe("expiry and plan limit", () => {
		// Own user: the file's other creates share user-1's rate limit.
		const ownerContext = makeSession<Context>(makeUser({ id: "user-b10" }));

		beforeEach(() => {
			vi.mocked(auth.api.getFullOrganization).mockResolvedValue({
				...orgFixture,
				members: [{ userId: "user-b10", role: "owner", id: "member-b10" }],
			} as never);
		});

		it("rejects an expiry in the past", async () => {
			await expect(
				call(
					apiKeysRouter.create,
					{ name: "CI", expiresAt: new Date("2020-01-01") },
					{ context: ownerContext },
				),
			).rejects.toMatchObject({ code: "BAD_REQUEST" });
			expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
		});

		it("does not count expired keys toward the plan limit", async () => {
			// Two keys on a two-key plan, one of them expired: only the live one counts.
			const count = async (_owner: string, opts?: { live?: boolean }) =>
				opts?.live ? 1 : 2;
			// `as never`: the real ones return a PrismaPromise.
			vi.mocked(countApiKeys).mockImplementation(count as never);
			vi.mocked(countOrgApiKeys).mockImplementation(count as never);

			await expect(
				call(
					apiKeysRouter.create,
					{ name: "Personal" },
					{ context: ownerContext },
				),
			).resolves.toMatchObject({ id: KEY_ID });
			await expect(
				call(
					apiKeysRouter.create,
					{ name: "Org", organizationId: "org-1", scopes: ["api"] },
					{ context: ownerContext },
				),
			).resolves.toMatchObject({ id: KEY_ID });
		});
	});

	it("does not count the user's org keys toward the personal plan limit", async () => {
		// Two org keys, no personal key, on a two-key plan.
		const count = async (_owner: string, opts?: { personalOnly?: boolean }) =>
			opts?.personalOnly ? 0 : 2;
		// `as never`: the real one returns a PrismaPromise.
		vi.mocked(countApiKeys).mockImplementation(count as never);

		await expect(
			call(
				apiKeysRouter.create,
				{ name: "Personal" },
				{ context: makeSession<Context>(makeUser({ id: "user-b4-4" })) },
			),
		).resolves.toMatchObject({ id: KEY_ID });
	});

	describe("with apiConfig.apiKeyMaxLifetimeDays", () => {
		const NOW = new Date("2026-06-01T12:00:00Z");
		const DAY = 24 * 60 * 60 * 1000;
		const setMax = (days: number | undefined) => {
			(
				apiConfig as { apiKeyMaxLifetimeDays: number | undefined }
			).apiKeyMaxLifetimeDays = days;
		};

		beforeEach(() => {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(NOW);
			setMax(90);
		});

		afterEach(() => {
			vi.useRealTimers();
			setMax(undefined);
		});

		it("gives a key without expiry the maximum lifetime", async () => {
			await call(
				apiKeysRouter.create,
				{ name: "CI" },
				{ context: authenticatedContext },
			);
			expect(createApiKeyWithinLimit).toHaveBeenCalledWith(
				expect.objectContaining({
					expiresAt: new Date(NOW.getTime() + 90 * DAY),
				}),
			);
		});

		it("accepts an expiry within the maximum", async () => {
			const expiresAt = new Date(NOW.getTime() + 30 * DAY);
			await call(
				apiKeysRouter.create,
				{ name: "CI", expiresAt },
				{ context: authenticatedContext },
			);
			expect(createApiKeyWithinLimit).toHaveBeenCalledWith(
				expect.objectContaining({ expiresAt }),
			);
		});

		it("rejects an expiry beyond the maximum", async () => {
			await expect(
				call(
					apiKeysRouter.create,
					{ name: "CI", expiresAt: new Date(NOW.getTime() + 91 * DAY) },
					{ context: authenticatedContext },
				),
			).rejects.toMatchObject({ code: "BAD_REQUEST" });
			expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
		});
	});

	it("refuses org-level key creation by a plain member", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue({
			...orgFixture,
			members: [
				orgFixture.members[0],
				{ userId: "user-2", role: "member", id: "member-2" },
			],
		} as never);
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "Org Key by Member", organizationId: "org-1" },
				{ context: memberContext },
			),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "Insufficient permissions",
		});
		expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
	});

	it("allows org-level key creation by a key-holding role", async () => {
		const memberContext = makeSession<Context>(
			makeUser({ id: "user-2", role: "user" }),
		);

		const result = await call(
			apiKeysRouter.create,
			{ name: "Org Key by Member", organizationId: "org-1" },
			{ context: memberContext },
		);
		expect(result).toBeDefined();
		expect(result.key).toBeDefined();
	});

	it("passes scopes through for an org key", async () => {
		await call(
			apiKeysRouter.create,
			{ name: "Scoped Key", organizationId: "org-1", scopes: ["mcp"] },
			{ context: authenticatedContext },
		);

		expect(createApiKeyWithinLimit).toHaveBeenCalledWith({
			userId: "user-1",
			name: "Scoped Key",
			organizationId: "org-1",
			expiresAt: null,
			max: 2,
			scopes: ["mcp"],
		});
	});

	it("accepts the api scope on an org key", async () => {
		await call(
			apiKeysRouter.create,
			{ name: "API Key", organizationId: "org-1", scopes: ["api"] },
			{ context: authenticatedContext },
		);

		expect(createApiKeyWithinLimit).toHaveBeenCalledWith(
			expect.objectContaining({ scopes: ["api"] }),
		);
	});

	describe("with apiConfig.apiKeyCreateScopeFeatures", () => {
		// Own user: these calls must not spend user-1's mutation rate limit.
		const ownerContext = makeSession<Context>(makeUser({ id: "user-gates" }));
		pinCreateScopeGates({ api: "feature-on-no-plan" });
		beforeEach(() => {
			vi.mocked(auth.api.getFullOrganization).mockResolvedValue({
				...orgFixture,
				members: [{ userId: "user-gates", role: "owner", id: "member-g" }],
			} as never);
		});

		it("refuses a gated scope the org's plan lacks, at creation", async () => {
			await expect(
				call(
					apiKeysRouter.create,
					{ name: "API Key", organizationId: "org-1", scopes: ["api"] },
					{ context: ownerContext },
				),
			).rejects.toMatchObject({
				code: "FORBIDDEN",
				data: { feature: "feature-on-no-plan" },
			});
			expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
		});

		it("refuses an unscoped org key, which carries every scope", async () => {
			await expect(
				call(
					apiKeysRouter.create,
					{ name: "Full Key", organizationId: "org-1" },
					{ context: ownerContext },
				),
			).rejects.toMatchObject({ code: "FORBIDDEN" });
		});

		it("still creates org keys with ungated scopes", async () => {
			await call(
				apiKeysRouter.create,
				{ name: "MCP Key", organizationId: "org-1", scopes: ["mcp"] },
				{ context: ownerContext },
			);
			expect(createApiKeyWithinLimit).toHaveBeenCalledTimes(1);
		});

		// A personal key is unscoped and has no plan, so it would bypass every gate.
		it("refuses a personal key, which carries every scope without a plan", async () => {
			await expect(
				call(
					apiKeysRouter.create,
					{ name: "Personal" },
					{ context: ownerContext },
				),
			).rejects.toMatchObject({
				code: "FORBIDDEN",
				data: { feature: "feature-on-no-plan" },
			});
			expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
		});
	});

	it("rejects scopes on a personal key (scopes are an org-key concept)", async () => {
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "Scoped Key", scopes: ["mcp"] },
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	it("rejects an unknown scope", async () => {
		await expect(
			call(
				apiKeysRouter.create,
				{
					name: "Scoped Key",
					organizationId: "org-1",
					// Not in the vocabulary — the input type rejects it too.
					scopes: ["bogus-scope"] as never,
				},
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	it("rejects empty name", async () => {
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "" },
				{ context: authenticatedContext },
			),
		).rejects.toBeDefined();
	});

	it("rejects name exceeding 100 characters", async () => {
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "x".repeat(101) },
				{
					context: authenticatedContext,
				},
			),
		).rejects.toBeDefined();
	});

	it("throws UNAUTHORIZED when unauthenticated", async () => {
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "Key" },
				{
					context: unauthenticatedContext,
				},
			),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
	});
});

describe("apiKeys.list", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);
	});

	it("lists keys for the current user", async () => {
		vi.mocked(listApiKeys).mockResolvedValue([
			{ id: KEY_ID, name: "My Key", prefix: "futu_sk_abc..." },
		] as never);
		vi.mocked(countApiKeys).mockResolvedValue(1);

		const result = await call(
			apiKeysRouter.list,
			{},
			{ context: authenticatedContext },
		);

		expect(listApiKeys).toHaveBeenCalledWith("user-1", {
			take: 50,
			skip: 0,
		});
		expect(result).toEqual({
			items: [
				{
					id: KEY_ID,
					name: "My Key",
					prefix: "futu_sk_abc...",
					canRevoke: true,
				},
			],
			page: 1,
			limit: 50,
			total: 1,
			totalPages: 1,
		});
	});

	it("lists org keys when organizationId is provided", async () => {
		vi.mocked(listOrgApiKeys).mockResolvedValue([
			{
				id: "00000000-0000-4000-8000-000000000002",
				name: "Org Key",
				prefix: "futu_sk_xyz...",
			},
		] as never);
		vi.mocked(countOrgApiKeys).mockResolvedValue(1);

		const result = await call(
			apiKeysRouter.list,
			{ organizationId: "org-1" },
			{ context: authenticatedContext },
		);

		expect(listOrgApiKeys).toHaveBeenCalledWith("org-1", {
			take: 50,
			skip: 0,
		});
		expect(result.items).toHaveLength(1);
		expect(result.total).toBe(1);
	});

	it("filters org keys by scope", async () => {
		vi.mocked(listOrgApiKeys).mockResolvedValue([] as never);
		vi.mocked(countOrgApiKeys).mockResolvedValue(0);

		await call(
			apiKeysRouter.list,
			{ organizationId: "org-1", scope: "mcp", limit: 100 },
			{ context: authenticatedContext },
		);

		expect(listOrgApiKeys).toHaveBeenCalledWith("org-1", {
			take: 100,
			skip: 0,
			scope: "mcp",
		});
		expect(countOrgApiKeys).toHaveBeenCalledWith("org-1", { scope: "mcp" });
	});

	it("rejects an unknown scope filter", async () => {
		await expect(
			call(
				apiKeysRouter.list,
				{ organizationId: "org-1", scope: "root" as never },
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(listOrgApiKeys).not.toHaveBeenCalled();
	});

	it("marks every org key revocable for an owner", async () => {
		vi.mocked(listOrgApiKeys).mockResolvedValue([
			{ id: "key-a", userId: "user-1" },
			{ id: "key-b", userId: "user-2" },
		] as never);
		vi.mocked(countOrgApiKeys).mockResolvedValue(2);

		const result = await call(
			apiKeysRouter.list,
			{ organizationId: "org-1" },
			{ context: authenticatedContext },
		);

		expect(result.items.map((item) => item.canRevoke)).toEqual([true, true]);
	});

	it("marks only the member's own org keys revocable", async () => {
		vi.mocked(listOrgApiKeys).mockResolvedValue([
			{ id: "key-a", userId: "user-1" },
			{ id: "key-b", userId: "user-2" },
		] as never);
		vi.mocked(countOrgApiKeys).mockResolvedValue(2);

		const result = await call(
			apiKeysRouter.list,
			{ organizationId: "org-1" },
			{ context: memberContext },
		);

		expect(result.items.map((item) => [item.id, item.canRevoke])).toEqual([
			["key-a", false],
			["key-b", true],
		]);
	});

	it("lists a member only their own org keys (least privilege)", async () => {
		vi.mocked(listOrgApiKeys).mockResolvedValue([] as never);
		vi.mocked(countOrgApiKeys).mockResolvedValue(0);

		await call(
			apiKeysRouter.list,
			{ organizationId: "org-1" },
			{ context: memberContext },
		);

		expect(listOrgApiKeys).toHaveBeenCalledWith("org-1", {
			take: 50,
			skip: 0,
			userId: "user-2",
		});
		expect(countOrgApiKeys).toHaveBeenCalledWith("org-1", {
			userId: "user-2",
		});
	});

	it("lists an owner every org key, or only their own with mine", async () => {
		vi.mocked(listOrgApiKeys).mockResolvedValue([] as never);
		vi.mocked(countOrgApiKeys).mockResolvedValue(0);

		await call(
			apiKeysRouter.list,
			{ organizationId: "org-1" },
			{ context: authenticatedContext },
		);
		expect(listOrgApiKeys).toHaveBeenLastCalledWith("org-1", {
			take: 50,
			skip: 0,
		});

		await call(
			apiKeysRouter.list,
			{ organizationId: "org-1", mine: "true" },
			{ context: authenticatedContext },
		);
		expect(listOrgApiKeys).toHaveBeenLastCalledWith("org-1", {
			take: 50,
			skip: 0,
			userId: "user-1",
		});
	});

	it("returns empty items when no keys exist", async () => {
		vi.mocked(listApiKeys).mockResolvedValue([] as never);
		vi.mocked(countApiKeys).mockResolvedValue(0);

		const result = await call(
			apiKeysRouter.list,
			{},
			{ context: authenticatedContext },
		);

		expect(result).toEqual({
			items: [],
			page: 1,
			limit: 50,
			total: 0,
			totalPages: 1,
		});
	});
});

describe("apiKeys.revoke", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);
	});

	it("revokes a personal API key owned by the user", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-1",
			organizationId: null,
		} as never);
		vi.mocked(revokeApiKey).mockResolvedValue({
			id: KEY_ID,
			revokedAt: new Date(),
		} as never);

		const result = await call(
			apiKeysRouter.revoke,
			{ id: KEY_ID },
			{ context: authenticatedContext },
		);

		expect(revokeApiKey).toHaveBeenCalledWith(KEY_ID, { userId: "user-1" });
		expect(result).toEqual({ success: true });
	});

	it("revokes an org-level API key when user is org admin", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-2",
			organizationId: "org-1",
		} as never);
		vi.mocked(revokeApiKey).mockResolvedValue({
			id: KEY_ID,
			revokedAt: new Date(),
		} as never);

		const result = await call(
			apiKeysRouter.revoke,
			{ id: KEY_ID },
			{ context: authenticatedContext },
		);

		expect(revokeApiKey).toHaveBeenCalledWith(KEY_ID, {
			organizationId: "org-1",
		});
		expect(result).toEqual({ success: true });
	});

	it("member cannot revoke another member's org key (admin/owner only)", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-1",
			organizationId: "org-1",
		} as never);

		await expect(
			call(apiKeysRouter.revoke, { id: KEY_ID }, { context: memberContext }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(revokeApiKey).not.toHaveBeenCalled();
	});

	it("member may revoke an org key they created", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-2",
			organizationId: "org-1",
		} as never);
		vi.mocked(revokeApiKey).mockResolvedValue({ id: KEY_ID } as never);

		const result = await call(
			apiKeysRouter.revoke,
			{ id: KEY_ID },
			{ context: memberContext },
		);

		expect(revokeApiKey).toHaveBeenCalledWith(KEY_ID, {
			organizationId: "org-1",
		});
		expect(result).toEqual({ success: true });
	});

	it("a plain member may revoke an org key they created", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWithPlainMember as never,
		);
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-4",
			organizationId: "org-1",
		} as never);
		vi.mocked(revokeApiKey).mockResolvedValue({ id: KEY_ID } as never);

		const result = await call(
			apiKeysRouter.revoke,
			{ id: KEY_ID },
			{ context: plainMemberContext },
		);

		expect(revokeApiKey).toHaveBeenCalledWith(KEY_ID, {
			organizationId: "org-1",
		});
		expect(result).toEqual({ success: true });
	});

	it("a plain member cannot revoke another member's org key", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWithPlainMember as never,
		);
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-2",
			organizationId: "org-1",
		} as never);

		await expect(
			call(
				apiKeysRouter.revoke,
				{ id: KEY_ID },
				{ context: plainMemberContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(revokeApiKey).not.toHaveBeenCalled();
	});

	it("the creator cannot revoke an org key once they left the org", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-3",
			organizationId: "org-1",
		} as never);

		await expect(
			call(
				apiKeysRouter.revoke,
				{ id: KEY_ID },
				{ context: formerMemberContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(revokeApiKey).not.toHaveBeenCalled();
	});

	it("throws FORBIDDEN when revoking another user's personal key", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-2",
			organizationId: null,
		} as never);

		await expect(
			call(
				apiKeysRouter.revoke,
				{ id: KEY_ID },
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});

	it("throws NOT_FOUND when key does not exist", async () => {
		vi.mocked(getApiKey).mockResolvedValue(null as never);

		await expect(
			call(
				apiKeysRouter.revoke,
				{ id: KEY_ID_404 },
				{
					context: authenticatedContext,
				},
			),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	it("rejects invalid id format", async () => {
		await expect(
			call(
				apiKeysRouter.revoke,
				{ id: "not-a-uuid" },
				{ context: authenticatedContext },
			),
		).rejects.toBeDefined();
	});
});

describe("api key ids", () => {
	beforeEach(() => vi.clearAllMocks());

	// ApiKey.id is @default(cuid()) — revoke/delete must accept it.
	const CUID = "cmwcs8x2k0001qz8h4f3a9b7d";

	it.each([
		["revoke", "revokeApiKey"],
		["delete", "deleteApiKey"],
	] as const)("%s accepts a cuid key id", async (route, query) => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: CUID,
			userId: "user-1",
			organizationId: null,
		} as never);
		const mocks = { revokeApiKey, deleteApiKey };
		vi.mocked(mocks[query]).mockResolvedValue({ id: CUID } as never);
		await call(
			apiKeysRouter[route],
			{ id: CUID },
			{ context: authenticatedContext },
		);
		expect(mocks[query]).toHaveBeenCalledWith(CUID, { userId: "user-1" });
	});
});

describe("apiKeys.delete", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);
	});

	it("deletes a personal API key owned by the user", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-1",
			organizationId: null,
		} as never);
		vi.mocked(deleteApiKey).mockResolvedValue({
			id: KEY_ID,
		} as never);

		const result = await call(
			apiKeysRouter.delete,
			{ id: KEY_ID },
			{ context: authenticatedContext },
		);

		expect(deleteApiKey).toHaveBeenCalledWith(KEY_ID, { userId: "user-1" });
		expect(result).toEqual({ success: true });
	});

	it("deletes an org-level API key when user is org admin", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-2",
			organizationId: "org-1",
		} as never);
		vi.mocked(deleteApiKey).mockResolvedValue({
			id: KEY_ID,
		} as never);

		const result = await call(
			apiKeysRouter.delete,
			{ id: KEY_ID },
			{ context: authenticatedContext },
		);

		expect(deleteApiKey).toHaveBeenCalledWith(KEY_ID, {
			organizationId: "org-1",
		});
		expect(result).toEqual({ success: true });
	});

	it("member cannot delete another member's org key (admin/owner only)", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-1",
			organizationId: "org-1",
		} as never);

		await expect(
			call(apiKeysRouter.delete, { id: KEY_ID }, { context: memberContext }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(deleteApiKey).not.toHaveBeenCalled();
	});

	it("member may delete an org key they created", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-2",
			organizationId: "org-1",
		} as never);
		vi.mocked(deleteApiKey).mockResolvedValue({ id: KEY_ID } as never);

		const result = await call(
			apiKeysRouter.delete,
			{ id: KEY_ID },
			{ context: memberContext },
		);

		expect(deleteApiKey).toHaveBeenCalledWith(KEY_ID, {
			organizationId: "org-1",
		});
		expect(result).toEqual({ success: true });
	});

	it("a plain member may delete an org key they created", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWithPlainMember as never,
		);
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-4",
			organizationId: "org-1",
		} as never);
		vi.mocked(deleteApiKey).mockResolvedValue({ id: KEY_ID } as never);

		const result = await call(
			apiKeysRouter.delete,
			{ id: KEY_ID },
			{ context: plainMemberContext },
		);

		expect(deleteApiKey).toHaveBeenCalledWith(KEY_ID, {
			organizationId: "org-1",
		});
		expect(result).toEqual({ success: true });
	});

	it("a plain member cannot delete another member's org key", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWithPlainMember as never,
		);
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-2",
			organizationId: "org-1",
		} as never);

		await expect(
			call(
				apiKeysRouter.delete,
				{ id: KEY_ID },
				{ context: plainMemberContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(deleteApiKey).not.toHaveBeenCalled();
	});

	it("the creator cannot delete an org key once they left the org", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-3",
			organizationId: "org-1",
		} as never);

		await expect(
			call(
				apiKeysRouter.delete,
				{ id: KEY_ID },
				{ context: formerMemberContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(deleteApiKey).not.toHaveBeenCalled();
	});

	it("throws FORBIDDEN when deleting another user's personal key", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-2",
			organizationId: null,
		} as never);

		await expect(
			call(
				apiKeysRouter.delete,
				{ id: KEY_ID },
				{ context: authenticatedContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});

	it("throws NOT_FOUND when key does not exist", async () => {
		vi.mocked(getApiKey).mockResolvedValue(null as never);

		await expect(
			call(
				apiKeysRouter.delete,
				{ id: KEY_ID_404 },
				{
					context: authenticatedContext,
				},
			),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});
});

// A leaked key must not escalate (wider scopes) or entrench itself.
describe("API-key-authenticated callers cannot manage API keys", () => {
	const orgKeyContext: Context = {
		...authenticatedContext,
		apiKey: { id: "key-caller", organizationId: "org-1" },
	};
	const personalKeyContext: Context = {
		...authenticatedContext,
		apiKey: { id: "key-caller", organizationId: null },
	};

	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getOrganizationWithMembers).mockResolvedValue({
			id: "org-1",
			name: "Acme",
			slug: "acme",
			members: [
				{
					id: "member-1",
					userId: "user-1",
					role: "owner",
					user: { email: "test@fuutu.local" },
				},
			],
		} as never);
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgFixture as never,
		);
		vi.mocked(createApiKeyWithinLimit).mockResolvedValue({
			id: KEY_ID,
			key: "futu_sk_abc123",
			prefix: "futu_sk_abc...",
		});
		vi.mocked(countApiKeys).mockResolvedValue(0);
		vi.mocked(countOrgApiKeys).mockResolvedValue(0);
		vi.mocked(listApiKeys).mockResolvedValue([] as never);
		vi.mocked(listOrgApiKeys).mockResolvedValue([] as never);
		vi.mocked(revokeApiKey).mockResolvedValue({ id: KEY_ID } as never);
		vi.mocked(deleteApiKey).mockResolvedValue({ id: KEY_ID } as never);
	});

	it("org key cannot create an org key for its own org", async () => {
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "Minted", organizationId: "org-1", scopes: ["mcp"] },
				{ context: orgKeyContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
	});

	it("personal key cannot create a personal key", async () => {
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "Minted" },
				{ context: personalKeyContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
	});

	it("personal key cannot create an org key", async () => {
		await expect(
			call(
				apiKeysRouter.create,
				{ name: "Minted", organizationId: "org-1" },
				{ context: personalKeyContext },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(createApiKeyWithinLimit).not.toHaveBeenCalled();
	});

	it.each([
		["revoke", "revokeApiKey"],
		["delete", "deleteApiKey"],
	] as const)(
		"personal key cannot %s the owner's other keys",
		async (route, query) => {
			vi.mocked(getApiKey).mockResolvedValue({
				id: KEY_ID,
				userId: "user-1",
				organizationId: null,
			} as never);
			const mocks = { revokeApiKey, deleteApiKey };

			await expect(
				call(
					apiKeysRouter[route],
					{ id: KEY_ID },
					{ context: personalKeyContext },
				),
			).rejects.toMatchObject({ code: "FORBIDDEN" });
			expect(mocks[query]).not.toHaveBeenCalled();
		},
	);

	it.each([
		["revoke", "revokeApiKey"],
		["delete", "deleteApiKey"],
	] as const)("org key cannot %s an org key", async (route, query) => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-1",
			organizationId: "org-1",
		} as never);
		const mocks = { revokeApiKey, deleteApiKey };

		await expect(
			call(apiKeysRouter[route], { id: KEY_ID }, { context: orgKeyContext }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks[query]).not.toHaveBeenCalled();
	});

	it("org key may still list its org's keys", async () => {
		await expect(
			call(
				apiKeysRouter.list,
				{ organizationId: "org-1" },
				{ context: orgKeyContext },
			),
		).resolves.toMatchObject({ items: [], total: 0 });
	});

	it("session caller is unaffected", async () => {
		vi.mocked(getApiKey).mockResolvedValue({
			id: KEY_ID,
			userId: "user-1",
			organizationId: null,
		} as never);

		await expect(
			call(
				apiKeysRouter.create,
				{ name: "Session Key" },
				{ context: authenticatedContext },
			),
		).resolves.toMatchObject({ id: KEY_ID });
		await expect(
			call(
				apiKeysRouter.revoke,
				{ id: KEY_ID },
				{ context: authenticatedContext },
			),
		).resolves.toEqual({ success: true });
		await expect(
			call(
				apiKeysRouter.delete,
				{ id: KEY_ID },
				{ context: authenticatedContext },
			),
		).resolves.toEqual({ success: true });
	});
});
