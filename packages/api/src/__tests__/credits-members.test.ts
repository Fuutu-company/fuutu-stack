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
// A plain member holds no CREDIT permission (owner decision 2026-12-06:
// members use the app, never configure it). The non-manager view (only
// your own row) still serves a custom role that reads credits without
// managing them — `reader` here. Literal permission string: importing
// rbac in this factory would load the module being mocked.
vi.mock("../../../rbac/src/app-org-roles", () => ({
	appOrgRoles: { reader: { base: "member", grants: ["view:credit"] } },
}));
vi.mock("@fuutu/db", () => ({
	getOrganizationWithMembers: mocks.getOrganizationWithMembers,
	listCreditMemberUsage: mocks.listCreditMemberUsage,
	isOrganizationMember: mocks.isOrganizationMember,
	findOrganizationMember: vi.fn(async () => null),
	updateCreditMemberAllowance: mocks.updateCreditMemberAllowance,
	getCreditBalance: mocks.getCreditBalance,
	getActiveSubscriptionForUser: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionForOrganization: vi.fn().mockResolvedValue(null),
}));
vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	ensureCreditsBeforeConsume: mocks.ensureCreditsBeforeConsume,
}));
// Audit calls as rows: `{ action, ...input }`.
vi.mock("@fuutu/logs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@fuutu/logs")>();
	const asRow = (id: string, input: object = {}) => ({ action: id, ...input });
	return {
		...actual,
		audit: {
			...actual.audit,
			record: (id: string, input?: object) =>
				mocks.auditRecord(asRow(id, input)),
			recordStrict: (id: string, input?: object) =>
				mocks.auditRecord(asRow(id, input)),
		},
	};
});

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

type Role = "owner" | "admin" | "member" | "reader";
function orgWithRole(role: Role, targetRole: Role = "member") {
	mocks.getFullOrganization.mockResolvedValue({
		id: "org-1",
		slug: "acme",
		members: [
			{ id: "m-1", userId: "user-1", role },
			{ id: "m-2", userId: "user-2", role: targetRole },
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

beforeEach(() => {
	// Member caps are opt-in per meter (review D2); these tests cap members.
	if (aiMeter) aiMeter.organization = { memberCaps: true };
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
		// The UI offers edits only where credits.updateMember allows them.
		expect(
			Object.fromEntries(result.members.map((m) => [m.userId, m.editable])),
		).toEqual({ "user-1": false, "user-2": true });
	});

	it("a plain member is refused (FORBIDDEN)", async () => {
		mocks.getFullOrganization.mockResolvedValue({
			id: "org-1",
			members: [
				{ id: "m-1", userId: "user-1", role: "admin" },
				{ id: "m-2", userId: "user-2", role: "member" },
			],
		});
		await expect(
			call(getMemberUsage, listInput, { context: asUser("user-2") }),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "Insufficient permissions",
		});
	});

	it("a role that reads credits without managing them sees only themselves", async () => {
		mocks.getFullOrganization.mockResolvedValue({
			id: "org-1",
			members: [
				{ id: "m-1", userId: "user-1", role: "admin" },
				{ id: "m-2", userId: "user-2", role: "reader" },
			],
		});
		const result = await call(getMemberUsage, listInput, {
			context: asUser("user-2"),
		});
		expect(result.canManage).toBe(false);
		expect(result.members.map((m) => m.userId)).toEqual(["user-2"]);
		// Whoever may read the org's credits sees its pool (the
		// `memberSeesPoolRemaining` flag is gone with member access).
		expect(result.pool).not.toBeNull();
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
				targetId: "user-2",
				details: expect.objectContaining({ meter: "ai_tokens", cap: 100 }),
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
			call(
				updateMemberAllowance,
				{ ...capInput, userId: "user-9" },
				{ context: asUser("user-1") },
			),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		expect(mocks.updateCreditMemberAllowance).not.toHaveBeenCalled();
	});

	// Regression (review S2): an org admin could lift their own cap or cap
	// the owner. Same rank rule as members.updateRole.
	it("nobody changes their own allowance", async () => {
		orgWithRole("owner");
		await expect(
			call(
				updateMemberAllowance,
				{ ...capInput, userId: "user-1" },
				{ context: asUser("user-1") },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.updateCreditMemberAllowance).not.toHaveBeenCalled();
	});

	it.each([
		["an owner", "owner"],
		["another admin", "admin"],
	] as const)("an admin may not cap %s", async (_n, targetRole) => {
		orgWithRole("admin", targetRole);
		await expect(
			call(updateMemberAllowance, capInput, { context: asUser("user-1") }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.updateCreditMemberAllowance).not.toHaveBeenCalled();
	});

	it("an owner may cap an admin", async () => {
		orgWithRole("owner", "admin");
		await expect(
			call(updateMemberAllowance, capInput, { context: asUser("user-1") }),
		).resolves.toMatchObject({ cap: 100 });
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

	// QA B16: "Give more" took 99,999,999 — a share above the org's whole
	// grant, and it can only go up until the period ends, so a typo stuck.
	it("a share above the organization's grant this period is refused with the maximum", async () => {
		if (aiMeter) aiMeter.organization = { allocation: "perMember" };
		orgWithRole("owner");
		await expect(
			call(
				updateMemberAllowance,
				{ ...capInput, cap: undefined, included: 99_999_999 },
				{ context: asUser("user-1") },
			),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			data: { reason: "share_above_grant", max: 1_000 },
		});
		expect(mocks.updateCreditMemberAllowance).not.toHaveBeenCalled();
	});

	it("a share equal to the organization's grant is accepted", async () => {
		if (aiMeter) aiMeter.organization = { allocation: "perMember" };
		orgWithRole("owner");
		await call(
			updateMemberAllowance,
			{ ...capInput, cap: undefined, included: 1_000 },
			{ context: asUser("user-1") },
		);
		expect(mocks.updateCreditMemberAllowance).toHaveBeenCalledWith(
			expect.objectContaining({ included: 1_000 }),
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
