import { makeSession, makeUser } from "@fuutu/test-utils";
import { call, ORPCError } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

// The current plan comes from the entitlement, so a manual plan counts too.

const mocks = vi.hoisted(() => ({
	getOrgEntitlement: vi.fn(),
	getUserEntitlement: vi.fn(),
	requireOrgPermissionAccess: vi.fn(),
}));

vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	getOrgEntitlement: mocks.getOrgEntitlement,
	getUserEntitlement: mocks.getUserEntitlement,
}));
vi.mock("../orpc/org-access", async (importOriginal) => ({
	...(await importOriginal<typeof import("../orpc/org-access")>()),
	requireOrgPermissionAccess: mocks.requireOrgPermissionAccess,
}));
vi.mock("@fuutu/db", () => ({}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: vi.fn() } },
}));

const { subscriptionsRouter } = await import(
	"../modules/payments/subscriptions/router"
);

const context = makeSession<Context>(makeUser());

beforeEach(() => {
	vi.clearAllMocks();
	mocks.requireOrgPermissionAccess.mockResolvedValue({});
});

describe("payments.subscription.plan", () => {
	it("an organization's current plan is its entitlement's plan — a manual Pro plan, not Free", async () => {
		mocks.getOrgEntitlement.mockResolvedValue({
			planId: "pro",
			hasManual: true,
		});
		const result = await call(
			subscriptionsRouter.plan,
			{ organizationId: "org-1" },
			{ context },
		);
		expect(result).toEqual({ planId: "pro", hasManual: true });
		expect(mocks.getOrgEntitlement).toHaveBeenCalledWith("org-1");
		expect(mocks.requireOrgPermissionAccess).toHaveBeenCalledWith(
			"org-1",
			"user-1",
			"view:payment",
			expect.anything(),
		);
	});

	it("the caller's own plan without an organization", async () => {
		mocks.getUserEntitlement.mockResolvedValue({ planId: "free" });
		const result = await call(subscriptionsRouter.plan, {}, { context });
		expect(result).toEqual({ planId: "free", hasManual: false });
		expect(mocks.getUserEntitlement).toHaveBeenCalledWith("user-1");
		expect(mocks.getOrgEntitlement).not.toHaveBeenCalled();
	});

	it("another organization's plan is refused before it is read", async () => {
		mocks.requireOrgPermissionAccess.mockRejectedValue(
			new ORPCError("FORBIDDEN"),
		);
		await expect(
			call(subscriptionsRouter.plan, { organizationId: "org-x" }, { context }),
		).rejects.toThrow();
		expect(mocks.getOrgEntitlement).not.toHaveBeenCalled();
	});
});
