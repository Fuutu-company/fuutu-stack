import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

vi.mock("@fuutu/db", () => ({
	listAuditLogsPage: vi.fn(),
	listOrganizationMemberUserIds: vi.fn(),
}));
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

const { listAuditLogsPage, listOrganizationMemberUserIds } = await import(
	"@fuutu/db"
);
const { readPolicy } = await import("../orpc/policy-markers");
const { apiConfig } = await import("../config");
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
const { auditLogsToCsv, toAuditLogView } = await import(
	"../modules/audit-logs/shared"
);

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
	targetUser: null,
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
	vi.mocked(listOrganizationMemberUserIds)
		.mockReset()
		.mockImplementation(async (_org, ids) => new Set(ids));
	auditRecord.mockReset().mockResolvedValue(undefined);
	setAuditConfigForTesting(null);
});

/** The app opts into showing IP and user agent to org admins. */
function showClientData() {
	setAuditConfigForTesting({
		...auditConfig,
		privacy: {
			...auditConfig.privacy,
			org: { ...auditConfig.privacy.org, showIp: true, showUserAgent: true },
		},
	});
}

describe("organizations.auditLogs.list", () => {
	// Review D4: IP and user agent are opt-in for org admins.
	it("hides IP and user agent from org admins unless the app opts in", async () => {
		setAuditConfigForTesting({
			...auditConfig,
			privacy: {
				...auditConfig.privacy,
				org: {
					...auditConfig.privacy.org,
					showIp: false,
					showUserAgent: false,
				},
			},
		});
		const result = await call(
			listOrgAuditLogsProcedure,
			{ organizationId: "org-1" },
			{ context },
		);
		expect(result.items[0]).toMatchObject({ ip: null, userAgent: null });
	});

	it("checks audit-log:view and reads only the org's rows within the plan window", async () => {
		showClientData();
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
			// Regression (security review #5): a system-scope row naming the
			// organization stayed visible in its log.
			scopes: ["org", null],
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

/**
 * Regression (#1): org admins saw the IP and user agent of people who are
 * not (or no longer) members — an invitee who rejected, a removed member,
 * support staff on a generic row.
 */
describe("organizations.auditLogs IP visibility", () => {
	beforeEach(showClientData);

	it("shows IP and user agent only for rows of current members", async () => {
		vi.mocked(listAuditLogsPage).mockResolvedValue({
			items: [
				row({ id: "a1", userId: "user-1" }),
				row({ id: "a2", userId: "outsider", user: null }),
				row({ id: "a3", userId: null, user: null }),
			] as never,
			nextCursor: null,
		});
		vi.mocked(listOrganizationMemberUserIds).mockResolvedValue(
			new Set(["user-1"]),
		);
		const result = await call(
			listOrgAuditLogsProcedure,
			{ organizationId: "org-1" },
			{ context },
		);
		expect(listOrganizationMemberUserIds).toHaveBeenCalledWith("org-1", [
			"user-1",
			"outsider",
		]);
		expect(result.items.map((i) => [i.id, i.ip, i.userAgent])).toEqual([
			["a1", "203.0.113.4", "UA"],
			["a2", null, null],
			["a3", null, null],
		]);
	});

	it("applies the same rule to the CSV export", async () => {
		vi.mocked(listAuditLogsPage).mockResolvedValue({
			items: [row({ userId: "outsider", user: null })] as never,
			nextCursor: null,
		});
		vi.mocked(listOrganizationMemberUserIds).mockResolvedValue(new Set());
		const result = await call(
			exportOrgAuditLogsProcedure,
			{ organizationId: "org-1" },
			{ context },
		);
		expect(result.csv).not.toContain("203.0.113.4");
	});
});

/**
 * Regression (security review #1): user-target labels were resolved over
 * all accounts — org admins saw the current name and email of people who
 * had left, and a mapper could turn any user id into a lookup.
 */
describe("organizations.auditLogs user-target labels", () => {
	const anna = { id: "anna", email: "anna@example.com", name: "Anna" };
	const gone = { id: "gone", email: "gone@example.com", name: "Gone" };

	it("names current members only; anyone else is a former member", async () => {
		vi.mocked(listAuditLogsPage).mockResolvedValue({
			items: [
				row({ id: "r1", targetId: "anna", targetUser: anna }),
				row({ id: "r2", targetId: "gone", targetUser: gone }),
				row({
					id: "r3",
					targetId: "gone",
					targetUser: null,
					metadata: { targetLabel: "smuggled@example.com" },
				}),
			] as never,
			nextCursor: null,
		});
		vi.mocked(listOrganizationMemberUserIds).mockResolvedValue(
			new Set(["user-1", "anna"]),
		);
		const result = await call(
			listOrgAuditLogsProcedure,
			{ organizationId: "org-1" },
			{ context },
		);
		const [r1, r2, r3] = result.items;
		expect(r1?.target).toEqual({ type: "user", id: "anna", label: "Anna" });
		expect(r1?.targetEmail).toBe("anna@example.com");
		expect(r2?.target).toEqual({
			type: "user",
			id: "gone",
			label: null,
			former: true,
		});
		expect(r2?.targetEmail).toBeNull();
		// A stored label never names a user target.
		expect(r3?.target?.label).toBeNull();
		expect(JSON.stringify(result)).not.toContain("gone@example.com");
		expect(JSON.stringify(result)).not.toContain("smuggled@example.com");
	});

	it("keeps former members' names out of the CSV export", async () => {
		vi.mocked(listAuditLogsPage).mockResolvedValue({
			items: [row({ targetId: "gone", targetUser: gone })] as never,
			nextCursor: null,
		});
		vi.mocked(listOrganizationMemberUserIds).mockResolvedValue(new Set());
		const result = await call(
			exportOrgAuditLogsProcedure,
			{ organizationId: "org-1" },
			{ context },
		);
		expect(result.csv).not.toContain("gone@example.com");
		expect(result.csv).not.toContain('"Gone"');
	});

	it("names only the user's own account in their activity", async () => {
		vi.mocked(listAuditLogsPage).mockResolvedValue({
			items: [
				row({
					targetId: "user-1",
					targetUser: { id: "user-1", email: "me@example.com", name: "Me" },
				}),
				row({ targetId: "anna", targetUser: anna }),
			] as never,
			nextCursor: null,
		});
		const result = await call(listMySecurityActivityProcedure, {}, { context });
		expect(result.items.map((i) => i.target?.label)).toEqual(["Me", null]);
	});
});

/**
 * Regression (#6): the org list had no rate limit, admitted every API key
 * and support staff while impersonating.
 */
describe("organizations.auditLogs.list access", () => {
	const keyContext = (scopes: string[]) =>
		({
			...context,
			apiKey: { id: "key-1", organizationId: "org-1", scopes },
		}) as Context;

	it("is rate limited (auditRead)", () => {
		expect(
			readPolicy(listOrgAuditLogsProcedure["~orpc"].middlewares).rateLimit,
		).toBe(true);
		expect(apiConfig.rateLimit.endpoints.auditRead).toBeDefined();
	});

	it("refuses impersonation sessions", async () => {
		const impersonated = makeSession<Context>(makeUser({ id: "user-1" }));
		(
			impersonated.session?.session as { impersonatedBy?: string }
		).impersonatedBy = "admin-1";
		await expect(
			call(
				listOrgAuditLogsProcedure,
				{ organizationId: "org-1" },
				{
					context: impersonated,
				},
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(listAuditLogsPage).not.toHaveBeenCalled();
	});

	it("admits API keys only with the audit:read scope", async () => {
		await expect(
			call(
				listOrgAuditLogsProcedure,
				{ organizationId: "org-1" },
				{
					context: keyContext(["api"]),
				},
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(
			call(
				listOrgAuditLogsProcedure,
				{ organizationId: "org-1" },
				{
					context: keyContext([]),
				},
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(
			call(
				listOrgAuditLogsProcedure,
				{ organizationId: "org-1" },
				{
					context: keyContext(["api", "audit:read"]),
				},
			),
		).resolves.toMatchObject({ nextCursor: "next" });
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
				details: { format: "csv", rows: 1 },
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
			toAuditLogView(
				{
					...row({ metadata: { name: '=HYPERLINK("x")' }, userAgent: "-cmd" }),
					user: { id: "u", email: "@sum(a1)", name: null },
				} as never,
				{ showIp: true, showUserAgent: true },
			),
		]);
		const line = csv.split("\r\n")[1] ?? "";
		expect(line).toContain(`"'@sum(a1)"`);
		expect(line).toContain(`"'-cmd"`);
		expect(line).not.toMatch(/(^|,)"?=/);
	});
});

describe("toAuditLogView — target and details", () => {
	const full = { showIp: true, showUserAgent: true };

	it("splits the stored metadata into details, changes and the target label", () => {
		const view = toAuditLogView(
			row({
				eventId: "org.invitation.created",
				targetType: "invitation",
				targetId: "inv-1",
				metadata: { role: "admin", targetLabel: "bob@example.com" },
			}) as never,
			full,
		);
		expect(view.target).toEqual({
			type: "invitation",
			id: "inv-1",
			label: "bob@example.com",
		});
		expect(view.details).toEqual({ role: "admin" });
		expect(view.changes).toBeNull();
	});

	it("labels a user target with the account's current name", () => {
		const view = toAuditLogView(
			row({
				eventId: "org.member.role_changed",
				metadata: { changes: { role: { from: "member", to: "admin" } } },
				targetUser: { id: "user-2", email: "anna@example.com", name: "Anna" },
			}) as never,
			full,
		);
		expect(view.target?.label).toBe("Anna");
		expect(view.targetEmail).toBe("anna@example.com");
		expect(view.changes).toEqual({ role: { from: "member", to: "admin" } });
	});

	it("exports target label, details and changes as CSV columns", () => {
		const csv = auditLogsToCsv([
			toAuditLogView(
				row({
					targetType: "invitation",
					targetId: "inv-1",
					metadata: {
						role: "member",
						targetLabel: "bob@example.com",
						changes: { role: { from: "member", to: "admin" } },
					},
				}) as never,
				full,
			),
		]);
		const [header, line] = csv.split("\r\n");
		expect(header).toContain("targetLabel");
		expect(header).toContain("details");
		expect(header).toContain("changes");
		expect(line).toContain('"bob@example.com"');
		expect(line).toContain('"{""role"":""member""}"');
		expect(line).toContain('""from"":""member""');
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
