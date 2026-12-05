import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * Member credit usage (`credits.members`) and org-admin allowance changes
 * (`credits.updateMember`): who may see whom, who may cap or give more,
 * and what each meter mode allows.
 */

const mocks = vi.hoisted(() => ({
	getFullOrganization: vi.fn(),
	getOrganizationWithMembers: vi.fn(),
	listCreditMemberUsage: vi.fn(),
	isOrganizationMember: vi.fn(),
	updateCreditMemberAllowance: vi.fn(),
	getCreditBalance: vi.fn(),
	ensureCreditsBeforeConsume: vi.fn(),
	auditRecord: vi.fn(),
}));

vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: mocks.getFullOrganization } },
}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/db", () => ({
	getOrganizationWithMembers: mocks.getOrganizationWithMembers,
	listCreditMemberUsage: mocks.listCreditMemberUsage,
	isOrganizationMember: mocks.isOrganizationMember,
	updateCreditMemberAllowance: mocks.updateCreditMemberAllowance,
	getCreditBalance: mocks.getCreditBalance,
	getActiveSubscriptionForUser: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionForOrganization: vi.fn().mockResolvedValue(null),
}));
vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	ensureCreditsBeforeConsume: mocks.ensureCreditsBeforeConsume,
}));
vi.mock("@fuutu/logs", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/logs")>()),
	createAuditLogger: () => ({
		record: mocks.auditRecord,
		recordStrict: mocks.auditRecord,
	}),
}));

const { getMeter } = await import("@fuutu/credits");
const { paymentsConfig } = await import("@fuutu/payments/config");
const { getMemberUsage } = await import(
	"../modules/credits/procedures/members"
);
const { updateMemberAllowance } = await import(
	"../modules/credits/procedures/update-member"
);

const PERIOD_END = new Date("2027-01-01T00:00:00Z");
const aiMeter = getMeter("ai_tokens");
const kitOrgConfig = aiMeter?.organization;
const kitVisibility = paymentsConfig.memberUsageVisibility;

const asUser = (id: string) =>
	makeSession<Context>(makeUser({ id, email: `${id}@test.local` }));

function orgWithRole(role: "owner" | "admin" | "member") {
	mocks.getFullOrganization.mockResolvedValue({
		id: "org-1",
		slug: "acme",
		members: [
			{ id: "m-1", userId: "user-1", role },
			{ id: "m-2", userId: "user-2", role: "member" },
		],
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.getOrganizationWithMembers.mockResolvedValue({
		id: "org-1",
		members: [
			{ userId: "user-1", role: "admin", user: { email: "ada@test.local" } },
			{ userId: "user-2", role: "member", user: { email: "bob@test.local" } },
		],
	});
	mocks.listCreditMemberUsage.mockResolvedValue([
		{
			userId: "user-2",
			periodEnd: PERIOD_END,
			consumed: 40,
			extra: 0,
			cap: 100,
		},
	]);
	mocks.getCreditBalance.mockResolvedValue({
		recurringGranted: 1_000,
		recurringConsumed: 40,
		recurringPeriodEnd: PERIOD_END,
	});
	mocks.ensureCreditsBeforeConsume.mockResolvedValue({
		unlimited: false,
		planId: "free",
		overageEligible: false,
		memberIncluded: 250,
	});
	mocks.isOrganizationMember.mockResolvedValue(true);
	mocks.updateCreditMemberAllowance.mockImplementation(async (p) => ({
		userId: p.userId,
		meterKey: p.meterKey,
		consumed: 0,
		// Stored: only the extra over the live default share.
		extra: Math.max(0, (p.included ?? 0) - p.defaultIncluded),
		cap: p.cap ?? null,
	}));
});

afterEach(() => {
	if (aiMeter) aiMeter.organization = kitOrgConfig;
	paymentsConfig.memberUsageVisibility = kitVisibility;
});

const listInput = { organizationId: "org-1", meterKey: "ai_tokens" };

describe("credits.members", () => {
	it("an org admin sees every member's usage and cap", async () => {
		orgWithRole("admin");
		const result = await call(getMemberUsage, listInput, {
			context: asUser("user-1"),
		});
		expect(result.canManage).toBe(true);
		expect(result.allocation).toBe("pool");
		expect(result.members).toEqual([
			expect.objectContaining({ userId: "user-1", consumed: 0, cap: null }),
			expect.objectContaining({ userId: "user-2", consumed: 40, cap: 100 }),
		]);
	});

	it("a plain member sees only themselves", async () => {
		orgWithRole("member");
		mocks.getFullOrganization.mockResolvedValue({
			id: "org-1",
			members: [
				{ id: "m-1", userId: "user-1", role: "admin" },
				{ id: "m-2", userId: "user-2", role: "member" },
			],
		});
		const result = await call(getMemberUsage, listInput, {
			context: asUser("user-2"),
		});
		expect(result.canManage).toBe(false);
		expect(result.members.map((m) => m.userId)).toEqual(["user-2"]);
	});

	it('"self" visibility hides other members from admins too', async () => {
		paymentsConfig.memberUsageVisibility = "self";
		orgWithRole("owner");
		const result = await call(getMemberUsage, listInput, {
			context: asUser("user-1"),
		});
		expect(result.members.map((m) => m.userId)).toEqual(["user-1"]);
	});

	it('"off" visibility answers NOT_FOUND', async () => {
		paymentsConfig.memberUsageVisibility = "off";
		orgWithRole("owner");
		await expect(
			call(getMemberUsage, listInput, { context: asUser("user-1") }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	it("a non-member gets FORBIDDEN", async () => {
		mocks.getFullOrganization.mockResolvedValue({
			id: "org-1",
			members: [{ id: "m-9", userId: "someone-else", role: "owner" }],
		});
		await expect(
			call(getMemberUsage, listInput, { context: asUser("user-1") }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});

	it("a perMember meter reports each member's share (default or raised)", async () => {
		if (aiMeter) aiMeter.organization = { allocation: "perMember" };
		mocks.listCreditMemberUsage.mockResolvedValue([
			{
				userId: "user-2",
				periodEnd: PERIOD_END,
				consumed: 40,
				// The admin's extra on top of the live default share (250).
				extra: 150,
				cap: null,
			},
		]);
		orgWithRole("admin");
		const result = await call(getMemberUsage, listInput, {
			context: asUser("user-1"),
		});
		expect(result.members).toEqual([
			expect.objectContaining({ userId: "user-1", included: 250 }),
			expect.objectContaining({ userId: "user-2", included: 400 }),
		]);
	});

	it("usage of an older period counts as zero", async () => {
		mocks.listCreditMemberUsage.mockResolvedValue([
			{
				userId: "user-2",
				periodEnd: new Date("2026-11-01T00:00:00Z"),
				consumed: 999,
				extra: 0,
				cap: 100,
			},
		]);
		orgWithRole("admin");
		const result = await call(getMemberUsage, listInput, {
			context: asUser("user-1"),
		});
		expect(result.members[1]).toMatchObject({ consumed: 0, cap: 100 });
	});
});

describe("credits.updateMember", () => {
	const capInput = {
		organizationId: "org-1",
		userId: "user-2",
		meterKey: "ai_tokens",
		cap: 100,
	};

	it("an org admin caps a member, with an org audit row", async () => {
		orgWithRole("admin");
		const result = await call(updateMemberAllowance, capInput, {
			context: asUser("user-1"),
		});
		expect(result).toMatchObject({ userId: "user-2", cap: 100 });
		expect(mocks.updateCreditMemberAllowance).toHaveBeenCalledWith(
			expect.objectContaining({
				organizationId: "org-1",
				userId: "user-2",
				meterKey: "ai_tokens",
				periodEnd: PERIOD_END,
				cap: 100,
			}),
		);
		expect(mocks.auditRecord).toHaveBeenCalledWith(
			expect.objectContaining({
				action: "org.credits.member_allowance_set",
				userId: "user-1",
				organizationId: "org-1",
				metadata: expect.objectContaining({
					targetUserId: "user-2",
					cap: 100,
				}),
			}),
		);
	});

	it("a plain member may not cap anyone (FORBIDDEN)", async () => {
		orgWithRole("member");
		await expect(
			call(updateMemberAllowance, capInput, { context: asUser("user-1") }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.updateCreditMemberAllowance).not.toHaveBeenCalled();
	});

	it("a target outside the organization is NOT_FOUND", async () => {
		orgWithRole("owner");
		mocks.isOrganizationMember.mockResolvedValue(false);
		await expect(
			call(updateMemberAllowance, capInput, { context: asUser("user-1") }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		expect(mocks.updateCreditMemberAllowance).not.toHaveBeenCalled();
	});

	it("giving more on a pool meter is a BAD_REQUEST", async () => {
		orgWithRole("owner");
		await expect(
			call(
				updateMemberAllowance,
				{ ...capInput, cap: undefined, included: 500 },
				{ context: asUser("user-1") },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	it("a meter with member caps off rejects a cap", async () => {
		if (aiMeter) aiMeter.organization = { memberCaps: false };
		orgWithRole("owner");
		await expect(
			call(updateMemberAllowance, capInput, { context: asUser("user-1") }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	it("gives a member more of a perMember meter for this period", async () => {
		if (aiMeter) aiMeter.organization = { allocation: "perMember" };
		orgWithRole("owner");
		await call(
			updateMemberAllowance,
			{ ...capInput, cap: undefined, included: 500 },
			{ context: asUser("user-1") },
		);
		expect(mocks.updateCreditMemberAllowance).toHaveBeenCalledWith(
			expect.objectContaining({ defaultIncluded: 250, included: 500 }),
		);
	});

	it("rejects an input with neither cap nor included", async () => {
		orgWithRole("owner");
		await expect(
			call(
				updateMemberAllowance,
				{ organizationId: "org-1", userId: "user-2", meterKey: "ai_tokens" },
				{ context: asUser("user-1") },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});
});
