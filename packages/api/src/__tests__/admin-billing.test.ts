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
}));

vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	assignManualPlan: mocks.assignManualPlan,
	updateManualPlan: mocks.updateManualPlan,
	removeManualPlan: mocks.removeManualPlan,
	getManualPlan: mocks.getManualPlan,
	listManualPlans: mocks.listManualPlans,
}));
vi.mock("@fuutu/cron", () => ({
	sendManualBillingNotice: mocks.sendManualBillingNotice,
}));
vi.mock("@fuutu/db", () => ({
	getUserAccessState: vi.fn(),
	isUserSessionLive: vi.fn(async () => true),
	getOrganizationById: vi.fn(),
}));
vi.mock("@fuutu/logs", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/logs")>()),
	createAuditLogger: () => ({
		record: mocks.auditRecord,
		recordStrict: mocks.auditRecord,
	}),
}));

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
});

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
				metadata: expect.objectContaining({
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
				metadata: expect.objectContaining({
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
				metadata: expect.objectContaining({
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
