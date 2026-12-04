import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/db", () => ({
	countOwnedOrganizationsForUser: vi.fn(),
}));

// The quota needs plan-resolver's checkLimit only; its import graph reads
// env at load time.
vi.mock("../plan-resolver", () => ({
	checkLimit: (limit: number | "unlimited" | false, count: number) => ({
		ok: limit === "unlimited" || (limit !== false && count < limit),
	}),
}));

vi.mock("../entitlements", () => ({
	getUserEntitlement: vi.fn(),
}));

const { countOwnedOrganizationsForUser } = await import("@fuutu/db");
const { getUserEntitlement } = await import("../entitlements");
const { LIMITS } = await import("../config");
const { getOrganizationQuota } = await import("../organization-quota");

function personalPlan(organizations: number | "unlimited" | false) {
	vi.mocked(getUserEntitlement).mockResolvedValue({
		limits: { ...LIMITS.free, organizations },
	} as never);
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("getOrganizationQuota", () => {
	it("counts owned orgs against the personal plan (no org context)", async () => {
		personalPlan(5);
		vi.mocked(countOwnedOrganizationsForUser).mockResolvedValue(1);

		await expect(getOrganizationQuota("u1")).resolves.toEqual({
			owned: 1,
			limit: 5,
			canCreate: true,
		});
		expect(getUserEntitlement).toHaveBeenCalledWith("u1");
		expect(countOwnedOrganizationsForUser).toHaveBeenCalledWith("u1");
	});

	it("is closed at the cap", async () => {
		personalPlan(5);
		vi.mocked(countOwnedOrganizationsForUser).mockResolvedValue(5);

		expect((await getOrganizationQuota("u1")).canCreate).toBe(false);
	});

	// A resolver can hand a user a bigger personal plan (e.g. admin-assigned).
	it("follows whatever the user entitlement resolves", async () => {
		personalPlan(100);
		vi.mocked(countOwnedOrganizationsForUser).mockResolvedValue(40);

		expect((await getOrganizationQuota("u1")).canCreate).toBe(true);
	});

	it("stays open on unlimited and closed when the plan has no orgs", async () => {
		vi.mocked(countOwnedOrganizationsForUser).mockResolvedValue(999);
		personalPlan("unlimited");
		expect((await getOrganizationQuota("u1")).canCreate).toBe(true);
		personalPlan(false);
		expect((await getOrganizationQuota("u1")).canCreate).toBe(false);
	});
});
