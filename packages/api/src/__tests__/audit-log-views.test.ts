import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

vi.mock("@fuutu/db", () => ({ listAuditLogsPage: vi.fn() }));
vi.mock("@fuutu/payments", () => ({ getOrgEntitlement: vi.fn() }));
vi.mock("../orpc/org-access", () => ({
	requireOrgPermissionAccess: vi.fn(),
}));
const auditRecord = vi.hoisted(() => vi.fn());
vi.mock("@fuutu/logs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@fuutu/logs")>();
	return { ...actual, audit: { ...actual.audit, record: auditRecord } };
});
vi.mock("@fuutu/auth", () => ({ auth: { api: {} } }));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));

const { listAuditLogsPage } = await import("@fuutu/db");
const { getOrgEntitlement } = await import("@fuutu/payments");
const { requireOrgPermissionAccess } = await import("../orpc/org-access");
const { auditConfig, setAuditConfigForTesting } = await import("@fuutu/logs");
const { listOrgAuditLogsProcedure } = await import(
	"../modules/audit-logs/procedures/org-list"
);
const { exportOrgAuditLogsProcedure } = await import(
	"../modules/audit-logs/procedures/org-export"
);
const { listMySecurityActivityProcedure } = await import(
	"../modules/audit-logs/procedures/my-activity"
);
const { auditLogsToCsv } = await import("../modules/audit-logs/shared");

const context = makeSession<Context>(makeUser({ id: "user-1" }));
const DAY = 24 * 60 * 60 * 1000;

const row = (patch: Record<string, unknown> = {}) => ({
	id: "a1",
	createdAt: new Date("2026-12-01T10:00:00Z"),
	eventId: "org.member.removed",
	action: "org.member.removed",
	category: "members",
	severity: "notice",
	scope: "org",
	outcome: "success",
	actorType: "user",
	actorId: "user-1",
	userId: "user-1",
	impersonatorId: null,
	organizationId: "org-1",
	targetType: "user",
	targetId: "user-2",
	source: "api",
	requestId: "r1",
	ip: "203.0.113.4",
	userAgent: "UA",
	metadata: { role: "member" },
	expiresAt: null,
	user: { id: "user-1", email: "owner@example.com", name: "Owner" },
	...patch,
});

const lastQuery = () => vi.mocked(listAuditLogsPage).mock.calls.at(-1)?.[0];

beforeEach(() => {
	vi.mocked(listAuditLogsPage)
		.mockReset()
		.mockResolvedValue({ items: [row()] as never, nextCursor: "next" });
	vi.mocked(getOrgEntitlement)
		.mockReset()
		.mockResolvedValue({ limits: { auditLogDays: 30 } } as never);
	vi.mocked(requireOrgPermissionAccess)
		.mockReset()
		.mockResolvedValue(undefined as never);
	auditRecord.mockReset().mockResolvedValue(undefined);
	setAuditConfigForTesting(null);
});

describe("organizations.auditLogs.list", () => {
	it("checks audit-log:view and reads only the org's rows within the plan window", async () => {
		const result = await call(
			listOrgAuditLogsProcedure,
			{ organizationId: "org-1", categories: ["members"] },
			{ context },
		);
		expect(requireOrgPermissionAccess).toHaveBeenCalledWith(
			"org-1",
			"user-1",
			"view:audit-log",
			expect.anything(),
		);
		const query = lastQuery();
		expect(query).toMatchObject({
			organizationId: "org-1",
			categories: ["members"],
			withoutImpersonation: true,
			take: 25,
		});
		const windowDays = (Date.now() - (query?.from?.getTime() ?? 0)) / DAY;
		expect(Math.round(windowDays)).toBe(30);
		expect(result.nextCursor).toBe("next");
		expect(result.items[0]).toMatchObject({
			ip: "203.0.113.4",
			userAgent: "UA",
		});
	});

	it("never reads further back than the plan allows", async () => {
		await call(
			listOrgAuditLogsProcedure,
			{ organizationId: "org-1", from: new Date(Date.now() - 400 * DAY) },
			{ context },
		);
		expect(
			Math.round((Date.now() - (lastQuery()?.from?.getTime() ?? 0)) / DAY),
		).toBe(30);
	});

	it("answers PAYMENT_REQUIRED on a plan without audit logs", async () => {
		vi.mocked(getOrgEntitlement).mockResolvedValue({
			limits: { auditLogDays: false },
		} as never);
		await expect(
			call(listOrgAuditLogsProcedure, { organizationId: "org-1" }, { context }),
		).rejects.toMatchObject({ code: "PAYMENT_REQUIRED" });
		expect(listAuditLogsPage).not.toHaveBeenCalled();
	});

	it("hides IPs, user agents and member sign-ins when privacy.org says so", async () => {
		setAuditConfigForTesting({
			...auditConfig,
			privacy: {
				...auditConfig.privacy,
				org: { showIp: false, showUserAgent: false, showMemberSessions: false },
			},
		});
		const result = await call(
			listOrgAuditLogsProcedure,
			{ organizationId: "org-1" },
			{ context },
		);
		expect(result.items[0]).toMatchObject({ ip: null, userAgent: null });
		expect(lastQuery()?.excludeEventIds).toEqual(["auth.session.created"]);
	});
});

describe("organizations.auditLogs.export", () => {
	it("exports the matching rows as CSV and records audit.exported", async () => {
		vi.mocked(listAuditLogsPage).mockResolvedValue({
			items: [row()] as never,
			nextCursor: null,
		});
		const result = await call(
			exportOrgAuditLogsProcedure,
			{ organizationId: "org-1", outcome: "denied" },
			{ context },
		);
		expect(lastQuery()).toMatchObject({
			organizationId: "org-1",
			outcome: "denied",
		});
		expect(result).toMatchObject({ rows: 1, truncated: false });
		expect(result.csv.split("\r\n")[0]).toContain("eventId");
		expect(result.csv).toContain('"org.member.removed"');
		expect(auditRecord).toHaveBeenCalledWith(
			"audit.exported",
			expect.objectContaining({
				organizationId: "org-1",
				userId: "user-1",
				metadata: { format: "csv", rows: 1 },
			}),
		);
	});

	it("stops at the export cap and says the file is truncated", async () => {
		const result = await call(
			exportOrgAuditLogsProcedure,
			{ organizationId: "org-1" },
			{ context },
		);
		expect(result.truncated).toBe(true);
		expect(
			vi
				.mocked(listAuditLogsPage)
				.mock.calls.every(([q]) => (q.take ?? 0) <= 500),
		).toBe(true);
	});
});

describe("auditLogsToCsv", () => {
	it("defuses spreadsheet formulas and quotes every cell", () => {
		const csv = auditLogsToCsv([
			{
				...row({ metadata: { name: '=HYPERLINK("x")' }, userAgent: "-cmd" }),
				user: { id: "u", email: "@sum(a1)", name: null },
			} as never,
		]);
		const line = csv.split("\r\n")[1] ?? "";
		expect(line).toContain(`"'@sum(a1)"`);
		expect(line).toContain(`"'-cmd"`);
		expect(line).not.toMatch(/(^|,)"?=/);
	});
});

describe("activity.security", () => {
	it("reads only the user's own security events, never impersonation or system rows", async () => {
		await call(listMySecurityActivityProcedure, {}, { context });
		expect(lastQuery()).toMatchObject({
			userId: "user-1",
			categories: ["auth", "security", "apiKeys"],
			scopes: ["user", "org", null],
			withoutImpersonation: true,
		});
	});
});
