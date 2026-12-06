import { APIError } from "better-auth/api";
import { describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/db", () => ({
	countOrganizationMembers: vi.fn(),
	getPurchasesByUserId: vi.fn(),
}));
vi.mock("@fuutu/payments", () => ({
	CHARGEABLE_SUBSCRIPTION_STATUSES: [],
	cancelAllSubscriptionsForOrganization: vi.fn(),
	cancelAllSubscriptionsForOrganizationOrThrow: vi.fn(),
	cancelSubscriptionNowOrThrow: vi.fn(),
	resolvePaymentProviderById: vi.fn(),
	updateSeatsInOrganizationSubscription: vi.fn(),
}));

const { syncSeatsAfterLeave } = await import("../hooks/payments-sync");

/**
 * Better Auth's `/organization/leave` runs no organizationHooks, so the
 * seat sync of `afterRemoveMember` never ran when a member left — the org
 * kept paying for the seat. `hooks.after` syncs it.
 */
describe("syncSeatsAfterLeave (hooks.after)", () => {
	it("syncs the org's seats once a member left", async () => {
		const sync = vi.fn();
		await syncSeatsAfterLeave(
			{
				path: "/organization/leave",
				returned: { id: "member-2" },
				body: { organizationId: "org-1" },
			},
			sync,
		);
		expect(sync).toHaveBeenCalledWith("org-1");
	});

	it("does nothing when leaving failed or on other endpoints", async () => {
		const sync = vi.fn();
		await syncSeatsAfterLeave(
			{
				path: "/organization/leave",
				returned: new APIError("BAD_REQUEST"),
				body: { organizationId: "org-1" },
			},
			sync,
		);
		await syncSeatsAfterLeave(
			{
				path: "/organization/remove-member",
				returned: {},
				body: { organizationId: "org-1" },
			},
			sync,
		);
		await syncSeatsAfterLeave(
			{ path: "/organization/leave", returned: {}, body: {} },
			sync,
		);
		expect(sync).not.toHaveBeenCalled();
	});
});
