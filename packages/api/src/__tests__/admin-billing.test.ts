import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * admin.billing.* — manual billing routes: off by default (NOT_FOUND
 * before auth), system admins only, never under impersonation, audited
 * with typed before/after values, the owner notified after success.
 */

vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getSession: vi.fn(), getFullOrganization: vi.fn() } },
}));

const mocks = vi.hoisted(() => ({
	assignManualPlan: vi.fn(),
	updateManualPlan: vi.fn(),
	removeManualPlan: vi.fn(),
	getManualPlan: vi.fn(),
	listManualPlans: vi.fn(),
	sendManualBillingNotice: vi.fn(),
	auditRecord: vi.fn(),
	grantManualCredits: vi.fn(),
	revokeManualCredits: vi.fn(),
	getCreditPackageById: vi.fn(),
	listManualCreditPackages: vi.fn(),
	getCreditBalance: vi.fn(),
	ensureCreditsBeforeConsume: vi.fn(),
}));

vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	assignManualPlan: mocks.assignManualPlan,
	updateManualPlan: mocks.updateManualPlan,
	removeManualPlan: mocks.removeManualPlan,
	getManualPlan: mocks.getManualPlan,
	listManualPlans: mocks.listManualPlans,
	ensureCreditsBeforeConsume: mocks.ensureCreditsBeforeConsume,
}));
vi.mock("@fuutu/credits", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/credits")>()),
	grantManualCredits: mocks.grantManualCredits,
	revokeManualCredits: mocks.revokeManualCredits,
}));
vi.mock("@fuutu/cron", () => ({
	sendManualBillingNotice: mocks.sendManualBillingNotice,
}));
vi.mock("@fuutu/db", () => ({
	getUserAccessState: vi.fn(),
	isUserSessionLive: vi.fn(async () => true),
	getOrganizationById: vi.fn(),
	getOrganizationMemberRole: vi.fn(async () => null),
	getCreditPackageById: mocks.getCreditPackageById,
	listManualCreditPackages: mocks.listManualCreditPackages,
	getCreditBalance: mocks.getCreditBalance,
}));
// Audit calls as rows: `{ action, ...input }` (input.details = metadata).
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

const db = await import("@fuutu/db");
const { ManualBillingError } = await import("@fuutu/payments");
const { paymentsConfig } = await import("@fuutu/payments/config");
const { adminRouter } = await import("../modules/admin/router");

const ADMIN_ID = "admin-1";
const REASON = "Partner contract #42";
const END = new Date("2027-03-01T00:00:00Z");

const admin = makeUser({
	id: ADMIN_ID,
	email: "admin@fuutu.local",
	role: "admin",
});
const plainUser = makeUser({
	id: "user-2",
	email: "ada@acme.test",
	role: "user",
});
const STATES: Record<string, Record<string, unknown>> = {
	[ADMIN_ID]: { email: "admin@fuutu.local", role: "admin" },
	"user-2": { email: "ada@acme.test", role: "user" },
};

const asAdmin = () => makeSession<Context>(admin);
function impersonated(): Context {
	const ctx = makeSession<Context>(admin);
	(ctx.session?.session as { impersonatedBy?: string }).impersonatedBy =
		"admin-9";
	return ctx;
}

const plan = (extra: Record<string, unknown> = {}) => ({
	purchaseId: "pur-1",
	owner: { organizationId: "org-1" },
	planId: "pro",
	status: "SCHEDULED_CANCEL",
	endsAt: END,
	active: true,
	createdAt: new Date("2026-12-01T00:00:00Z"),
	metadata: {
		assignedById: ADMIN_ID,
		assignedAt: "2026-12-01T00:00:00.000Z",
		reason: REASON,
		customerNote: null,
	},
	...extra,
});

const kitManual = structuredClone(paymentsConfig.manualBilling);

beforeEach(() => {
	vi.clearAllMocks();
	paymentsConfig.manualBilling = { ...kitManual, enabled: true };
	vi.mocked(db.getUserAccessState).mockImplementation(((id: string) => {
		const state = STATES[id];
		return Promise.resolve(
			state ? { id, banned: false, banExpires: null, ...state } : null,
		);
	}) as never);
	vi.mocked(db.getOrganizationById).mockResolvedValue({
		id: "org-1",
		name: "Acme",
		slug: "acme",
	} as never);
	mocks.assignManualPlan.mockResolvedValue({ plan: plan(), change: {} });
	mocks.updateManualPlan.mockResolvedValue({ plan: plan(), change: {} });
	mocks.removeManualPlan.mockResolvedValue({
		plan: plan({ active: false, status: "CANCELED" }),
		change: {},
	});
	mocks.getManualPlan.mockResolvedValue(plan());
	mocks.listManualPlans.mockResolvedValue([plan()]);
	mocks.sendManualBillingNotice.mockResolvedValue({ sent: 1, errors: [] });
	mocks.grantManualCredits.mockResolvedValue("pkg-1");
	mocks.getCreditPackageById.mockResolvedValue(pkg());
	mocks.listManualCreditPackages.mockResolvedValue([pkg()]);
	mocks.revokeManualCredits.mockResolvedValue({
		packageId: "pkg-1",
		userId: null,
		organizationId: "org-1",
		meterKey: "ai_tokens",
		revoked: 600,
	});
	mocks.ensureCreditsBeforeConsume.mockResolvedValue({ unlimited: false });
	mocks.getCreditBalance.mockResolvedValue({
		recurringPeriodEnd: new Date(Date.now() + 10 * 86_400_000),
	});
});

function pkg(extra: Record<string, unknown> = {}) {
	return {
		id: "pkg-1",
		userId: null,
		organizationId: "org-1",
		meterKey: "ai_tokens",
		amount: 1_000,
		consumed: 400,
		expiresAt: null,
		purchaseId: null,
		priority: 10,
		category: "support",
		customerNote: null,
		revokedAt: null,
		createdAt: new Date("2026-12-01T00:00:00Z"),
		...extra,
	};
}

afterEach(() => {
	paymentsConfig.manualBilling = kitManual;
});

const assignInput = {
	organizationId: "org-1",
	planId: "pro",
	endsAt: END,
	reason: REASON,
};

const ROUTES = [
	[
		"list",
		() => adminRouter.billing.manualPlans.list,
		{ organizationId: "org-1" },
	],
	["assign", () => adminRouter.billing.manualPlans.assign, assignInput],
	[
		"update",
		() => adminRouter.billing.manualPlans.update,
		{ purchaseId: "pur-1", endsAt: null, reason: REASON },
	],
	[
		"remove",
		() => adminRouter.billing.manualPlans.remove,
		{ purchaseId: "pur-1", reason: REASON },
	],
	[
		"creditGrants.list",
		() => adminRouter.billing.creditGrants.list,
		{ organizationId: "org-1" },
	],
	[
		"creditGrants.grant",
		() => adminRouter.billing.creditGrants.grant,
		{
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 1_000,
			validity: { kind: "untilUsed" },
			category: "support",
			reason: REASON,
		},
	],
	[
		"creditGrants.revoke",
		() => adminRouter.billing.creditGrants.revoke,
		{ packageId: "pkg-1", reason: REASON },
	],
] as const;

describe("admin.billing — module switch", () => {
	it.each(ROUTES)(
		"%s is NOT_FOUND while manual billing is off (the default)",
		async (_n, route, input) => {
			paymentsConfig.manualBilling = { ...kitManual };
			expect(kitManual.enabled).toBe(false);
			await expect(
				call(route() as never, input, { context: asAdmin() }),
			).rejects.toMatchObject({ code: "NOT_FOUND" });
			// Checked before auth: even an anonymous caller learns nothing.
			await expect(
				call(route() as never, input, { context: makeSession<Context>(null) }),
			).rejects.toMatchObject({ code: "NOT_FOUND" });
			expect(mocks.assignManualPlan).not.toHaveBeenCalled();
		},
	);
});

describe("admin.billing — access", () => {
	it.each(ROUTES)("%s: a plain user is FORBIDDEN", async (_n, route, input) => {
		await expect(
			call(route() as never, input, {
				context: makeSession<Context>(plainUser),
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});

	it.each(ROUTES.slice(1))(
		"%s: refused under impersonation",
		async (_n, route, input) => {
			await expect(
				call(route() as never, input, { context: impersonated() }),
			).rejects.toMatchObject({ code: "FORBIDDEN" });
			expect(mocks.assignManualPlan).not.toHaveBeenCalled();
			expect(mocks.updateManualPlan).not.toHaveBeenCalled();
			expect(mocks.removeManualPlan).not.toHaveBeenCalled();
		},
	);
});

describe("admin.billing.manualPlans", () => {
	it("assign: audited first with typed values, then notifies the owner", async () => {
		const result = await call(
			adminRouter.billing.manualPlans.assign,
			assignInput,
			{
				context: asAdmin(),
			},
		);
		expect(result.plan).toMatchObject({ purchaseId: "pur-1", planId: "pro" });
		expect(mocks.assignManualPlan).toHaveBeenCalledWith(
			expect.objectContaining({
				owner: { organizationId: "org-1" },
				planId: "pro",
				endsAt: END,
				assignedById: ADMIN_ID,
				reason: REASON,
			}),
		);
		expect(mocks.auditRecord).toHaveBeenCalledWith(
			expect.objectContaining({
				action: "admin.billing.plan_assign",
				userId: ADMIN_ID,
				organizationId: null,
				details: expect.objectContaining({
					targetOrganizationId: "org-1",
					reason: REASON,
					billing: expect.objectContaining({
						kind: "assign",
						planId: { from: null, to: "pro" },
						endsAt: { from: null, to: END.toISOString() },
					}),
				}),
			}),
		);
		// The audit row exists before the change runs.
		expect(mocks.auditRecord.mock.invocationCallOrder[0]).toBeLessThan(
			mocks.assignManualPlan.mock.invocationCallOrder[0] ?? 0,
		);
		expect(mocks.sendManualBillingNotice).toHaveBeenCalledWith(
			{ organizationId: "org-1" },
			{ kind: "planAssigned", planId: "pro", endsAt: END },
		);
	});

	it("assign: a refused change answers with a mapped error, a _failed audit row and no notice", async () => {
		mocks.assignManualPlan.mockRejectedValue(
			new ManualBillingError(
				"already_assigned",
				"The owner already has a manual plan",
			),
		);
		await expect(
			call(adminRouter.billing.manualPlans.assign, assignInput, {
				context: asAdmin(),
			}),
		).rejects.toMatchObject({ code: "CONFLICT" });
		expect(mocks.auditRecord).toHaveBeenCalledWith(
			expect.objectContaining({ action: "admin.billing.plan_assign_failed" }),
		);
		expect(mocks.sendManualBillingNotice).not.toHaveBeenCalled();
	});

	it("assign: needs a reason", async () => {
		await expect(
			call(
				adminRouter.billing.manualPlans.assign,
				{ ...assignInput, reason: "" },
				{ context: asAdmin() },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});

	it("update: limited → unlimited is audited as to_unlimited", async () => {
		await call(
			adminRouter.billing.manualPlans.update,
			{ purchaseId: "pur-1", endsAt: null, reason: REASON },
			{ context: asAdmin() },
		);
		expect(mocks.auditRecord).toHaveBeenCalledWith(
			expect.objectContaining({
				action: "admin.billing.plan_change",
				details: expect.objectContaining({
					billing: expect.objectContaining({
						term: "to_unlimited",
						endsAt: { from: END.toISOString(), to: null },
					}),
				}),
			}),
		);
		expect(mocks.sendManualBillingNotice).toHaveBeenCalledWith(
			{ organizationId: "org-1" },
			expect.objectContaining({ kind: "planChanged" }),
		);
	});

	it("update/remove: an ended or unknown plan is NOT_FOUND without an audit row", async () => {
		mocks.getManualPlan.mockResolvedValue(null);
		await expect(
			call(
				adminRouter.billing.manualPlans.remove,
				{ purchaseId: "pur-x", reason: REASON },
				{ context: asAdmin() },
			),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		expect(mocks.auditRecord).not.toHaveBeenCalled();
		expect(mocks.removeManualPlan).not.toHaveBeenCalled();
	});

	it("remove: audited with the plan it ended and notifies the owner", async () => {
		await call(
			adminRouter.billing.manualPlans.remove,
			{ purchaseId: "pur-1", reason: REASON },
			{ context: asAdmin() },
		);
		expect(mocks.auditRecord).toHaveBeenCalledWith(
			expect.objectContaining({
				action: "admin.billing.plan_remove",
				details: expect.objectContaining({
					billing: expect.objectContaining({
						kind: "remove",
						planId: { from: "pro", to: null },
					}),
				}),
			}),
		);
		expect(mocks.sendManualBillingNotice).toHaveBeenCalledWith(
			{ organizationId: "org-1" },
			{ kind: "planRemoved", planId: "pro" },
		);
	});

	it("a failing notice never fails the change", async () => {
		mocks.sendManualBillingNotice.mockRejectedValue(new Error("mail down"));
		await expect(
			call(adminRouter.billing.manualPlans.assign, assignInput, {
				context: asAdmin(),
			}),
		).resolves.toBeDefined();
	});
});

describe("admin.billing.creditGrants", () => {
	const grantInput = {
		organizationId: "org-1",
		meterKey: "ai_tokens",
		amount: 1_000,
		category: "goodwill" as const,
		reason: REASON,
		customerNote: "Sorry for the outage",
	};

	it.each([
		["untilUsed", { kind: "untilUsed" }, null],
		["untilDate", { kind: "untilDate", date: END }, END],
	] as const)(
		"grant %s: audited first, then granted and notified",
		async (_n, validity, expiresAt) => {
			await call(
				adminRouter.billing.creditGrants.grant,
				{ ...grantInput, validity },
				{ context: asAdmin() },
			);
			expect(mocks.grantManualCredits).toHaveBeenCalledWith({
				organizationId: "org-1",
				meterKey: "ai_tokens",
				amount: 1_000,
				expiresAt,
				category: "goodwill",
				customerNote: "Sorry for the outage",
				grantedById: ADMIN_ID,
			});
			expect(mocks.auditRecord).toHaveBeenCalledWith(
				expect.objectContaining({
					action: "admin.billing.credits_grant",
					details: expect.objectContaining({
						targetOrganizationId: "org-1",
						billing: expect.objectContaining({
							kind: "credits_grant",
							amount: 1_000,
							validity: validity.kind,
							category: "goodwill",
						}),
					}),
				}),
			);
			expect(mocks.auditRecord.mock.invocationCallOrder[0]).toBeLessThan(
				mocks.grantManualCredits.mock.invocationCallOrder[0] ?? 0,
			);
			expect(mocks.sendManualBillingNotice).toHaveBeenCalledWith(
				{ organizationId: "org-1" },
				{ kind: "creditsGranted", meterKey: "ai_tokens", amount: 1_000 },
			);
		},
	);

	it("grant untilPeriodEnd expires with the owner's running credit period", async () => {
		const periodEnd = new Date(Date.now() + 5 * 86_400_000);
		mocks.getCreditBalance.mockResolvedValue({ recurringPeriodEnd: periodEnd });
		await call(
			adminRouter.billing.creditGrants.grant,
			{ ...grantInput, validity: { kind: "untilPeriodEnd" } },
			{ context: asAdmin() },
		);
		expect(mocks.ensureCreditsBeforeConsume).toHaveBeenCalledWith(
			{ organizationId: "org-1" },
			"ai_tokens",
		);
		expect(mocks.grantManualCredits).toHaveBeenCalledWith(
			expect.objectContaining({ expiresAt: periodEnd }),
		);
	});

	it.each([
		[
			"a date in the past",
			{ validity: { kind: "untilDate", date: new Date("2020-01-01") } },
		],
		["an unknown meter", { meterKey: "nope", validity: { kind: "untilUsed" } }],
		[
			"an unknown category",
			{ category: "bribe", validity: { kind: "untilUsed" } },
		],
		["no reason", { reason: "", validity: { kind: "untilUsed" } }],
	])("grant refuses %s without granting or auditing", async (_n, override) => {
		await expect(
			call(
				adminRouter.billing.creditGrants.grant,
				{ ...grantInput, ...override } as never,
				{ context: asAdmin() },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.grantManualCredits).not.toHaveBeenCalled();
		expect(mocks.auditRecord).not.toHaveBeenCalled();
	});

	it("revoke: takes back the unused rest, audited, owner notified", async () => {
		const result = await call(
			adminRouter.billing.creditGrants.revoke,
			{ packageId: "pkg-1", reason: REASON },
			{ context: asAdmin() },
		);
		expect(result).toEqual({ revoked: 600 });
		expect(mocks.auditRecord).toHaveBeenCalledWith(
			expect.objectContaining({
				action: "admin.billing.credits_revoke",
				details: expect.objectContaining({
					billing: expect.objectContaining({
						kind: "credits_revoke",
						packageId: "pkg-1",
						amount: 600,
					}),
				}),
			}),
		);
		expect(mocks.sendManualBillingNotice).toHaveBeenCalledWith(
			{ organizationId: "org-1" },
			{ kind: "creditsRevoked", meterKey: "ai_tokens", amount: 600 },
		);
	});

	it.each([
		["a purchased top-up", { purchaseId: "pur-9", category: null }],
		["an already revoked grant", { revokedAt: new Date() }],
		["an expired grant", { expiresAt: new Date("2020-01-01") }],
	])("revoke refuses %s (NOT_FOUND, nothing audited)", async (_n, extra) => {
		mocks.getCreditPackageById.mockResolvedValue(pkg(extra));
		await expect(
			call(
				adminRouter.billing.creditGrants.revoke,
				{ packageId: "pkg-1", reason: REASON },
				{ context: asAdmin() },
			),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		expect(mocks.revokeManualCredits).not.toHaveBeenCalled();
		expect(mocks.auditRecord).not.toHaveBeenCalled();
	});

	it("list shows what is left of each grant", async () => {
		const result = await call(
			adminRouter.billing.creditGrants.list,
			{ organizationId: "org-1" },
			{ context: asAdmin() },
		);
		expect(result.items[0]).toMatchObject({
			packageId: "pkg-1",
			remaining: 600,
			active: true,
			category: "support",
		});
		// The choices the admin UI offers for a new grant.
		expect(result.meterKeys).toContain("ai_tokens");
		expect(result.categories).toEqual([
			"support",
			"goodwill",
			"refund",
			"promotion",
			"other",
		]);
	});
});

describe("admin.billing.creditGrants.list — what is left", () => {
	// Regression: a revoked grant still showed its full amount as remaining.
	it.each([
		["revoked", { revokedAt: new Date(), expiresAt: new Date() }],
		["expired", { expiresAt: new Date(Date.now() - 1_000) }],
	])("a %s grant has nothing left and is not active", async (_n, extra) => {
		mocks.listManualCreditPackages.mockResolvedValue([pkg(extra)]);
		const result = await call(
			adminRouter.billing.creditGrants.list,
			{ organizationId: "org-1" },
			{ context: asAdmin() },
		);
		expect(result.items[0]).toMatchObject({
			remaining: 0,
			consumed: 400,
			active: false,
		});
	});
});

describe("admin.billing.manualPlans.list", () => {
	it("returns the plans and which plans can be assigned to the owner", async () => {
		const result = await call(
			adminRouter.billing.manualPlans.list,
			{ organizationId: "org-1" },
			{ context: asAdmin() },
		);
		expect(result.items[0]).toMatchObject({
			purchaseId: "pur-1",
			planId: "pro",
			reason: REASON,
		});
		expect(result.assignablePlans).toContain("pro");
		// Add-ons stack on a plan; they are never assigned on their own.
		const { isAddonPlan } = await import("@fuutu/payments");
		expect(result.assignablePlans.some((id) => isAddonPlan(id as never))).toBe(
			false,
		);
	});
});

// Regression (review S1): a system admin could hand a plan or credits to
// themselves, or to an organization they belong to.
describe("admin.billing: no self-dealing", () => {
	const selfUser = {
		userId: ADMIN_ID,
		planId: "pro",
		endsAt: END,
		reason: REASON,
	};
	const grant = {
		meterKey: "ai_tokens",
		amount: 1_000,
		category: "goodwill" as const,
		reason: REASON,
		validity: { kind: "untilUsed" as const },
	};

	it("refuses assigning a plan to the admin's own account", async () => {
		await expect(
			call(adminRouter.billing.manualPlans.assign, selfUser, {
				context: asAdmin(),
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.assignManualPlan).not.toHaveBeenCalled();
		expect(mocks.auditRecord).not.toHaveBeenCalledWith(
			expect.objectContaining({ action: "admin.billing.plan_assign" }),
		);
	});

	it("refuses assigning a plan to an organization the admin belongs to", async () => {
		vi.mocked(db.getOrganizationMemberRole).mockResolvedValue("member");
		await expect(
			call(adminRouter.billing.manualPlans.assign, assignInput, {
				context: asAdmin(),
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(db.getOrganizationMemberRole).toHaveBeenCalledWith(
			"org-1",
			ADMIN_ID,
		);
		expect(mocks.assignManualPlan).not.toHaveBeenCalled();
	});

	it("refuses changing a manual plan the admin benefits from", async () => {
		mocks.getManualPlan.mockResolvedValue(plan());
		vi.mocked(db.getOrganizationMemberRole).mockResolvedValue("owner");
		await expect(
			call(
				adminRouter.billing.manualPlans.update,
				{ purchaseId: "pur-1", endsAt: null, reason: REASON },
				{ context: asAdmin() },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.updateManualPlan).not.toHaveBeenCalled();
	});

	it("refuses granting credits to the admin or their organization", async () => {
		await expect(
			call(
				adminRouter.billing.creditGrants.grant,
				{ ...grant, userId: ADMIN_ID },
				{ context: asAdmin() },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		vi.mocked(db.getOrganizationMemberRole).mockResolvedValue("admin");
		await expect(
			call(
				adminRouter.billing.creditGrants.grant,
				{ ...grant, organizationId: "org-1" },
				{ context: asAdmin() },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.grantManualCredits).not.toHaveBeenCalled();
		expect(mocks.auditRecord).not.toHaveBeenCalledWith(
			expect.objectContaining({ action: "admin.billing.credits_grant" }),
		);
	});
});
