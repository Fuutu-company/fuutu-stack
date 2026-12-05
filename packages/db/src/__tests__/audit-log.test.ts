import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../prisma/client", () => ({
	db: {
		auditLog: {
			create: vi.fn(),
			findMany: vi.fn(),
			count: vi.fn(),
			deleteMany: vi.fn(),
			groupBy: vi.fn(),
		},
		member: {
			findMany: vi.fn(),
		},
		user: {
			findMany: vi.fn(),
		},
	},
}));

import { db } from "../../prisma/client";
import {
	auditLogWhere,
	countAuditLogsByOrg,
	createAuditLog,
	deleteAuditLogsBefore,
	deleteExpiredAuditLogs,
	encodeAuditCursor,
	findAuditLogsByOrg,
	listAuditLogDates,
	listAuditLogOrganizationIdsBefore,
	listAuditLogsPage,
	listFilteredAuditLogDates,
	searchAuditLogs,
} from "../../prisma/queries/audit-log";
import { prismaAuditSink } from "../../prisma/sinks/audit";

beforeEach(() => {
	vi.clearAllMocks();
});

describe("createAuditLog", () => {
	it("passes organizationId through to the create", async () => {
		await createAuditLog({
			userId: "u1",
			organizationId: "org1",
			action: "organization.invite",
		});

		expect(db.auditLog.create).toHaveBeenCalledWith({
			data: expect.objectContaining({ organizationId: "org1" }),
		});
	});

	// QA B4-2: only a foreign-key failure means "acting user deleted".
	it("does not retry or hide other write errors", async () => {
		const timeout = Object.assign(new Error("timeout"), { code: "P1008" });
		vi.mocked(db.auditLog.create).mockRejectedValueOnce(timeout);

		await expect(
			createAuditLog({ userId: "u1", eventId: "org.updated" }),
		).rejects.toBe(timeout);
		expect(db.auditLog.create).toHaveBeenCalledTimes(1);
		expect(db.user.findMany).not.toHaveBeenCalled();
	});

	it("writes the row without the user reference when the acting user is gone", async () => {
		const fk = Object.assign(new Error("fk"), { code: "P2003" });
		vi.mocked(db.auditLog.create).mockRejectedValueOnce(fk);
		vi.mocked(db.user.findMany).mockResolvedValueOnce([] as never);

		await createAuditLog({
			userId: "u1",
			actorId: "u1",
			eventId: "user.deleted",
		});

		expect(db.auditLog.create).toHaveBeenLastCalledWith({
			data: expect.objectContaining({ userId: null, actorId: "u1" }),
		});
	});
});

describe("findAuditLogsByOrg", () => {
	it("filters on organizationId without resolving members", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);

		await findAuditLogsByOrg("org1", { take: 20, skip: 40 });

		expect(db.member.findMany).not.toHaveBeenCalled();
		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { organizationId: "org1" },
				take: 20,
				skip: 40,
			}),
		);
	});

	// Regression (QA B11): the dashboard feed showed the generic
	// `api.<procedure>` rows as "performed an action".
	it("leaves out the api.* safety-net rows with withoutApiNet", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);

		await findAuditLogsByOrg("org1", { take: 8, withoutApiNet: true });

		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					organizationId: "org1",
					NOT: { eventId: { startsWith: "api." } },
				},
				take: 8,
			}),
		);
	});

	it("applies the action prefix convention for bare domains", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);

		await findAuditLogsByOrg("org1", { action: "member" });

		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					organizationId: "org1",
					eventId: { startsWith: "member." },
				},
			}),
		);
	});
});

describe("countAuditLogsByOrg", () => {
	it("counts rows scoped by organizationId", async () => {
		vi.mocked(db.auditLog.count).mockResolvedValueOnce(7 as never);

		const total = await countAuditLogsByOrg("org1");

		expect(total).toBe(7);
		expect(db.member.findMany).not.toHaveBeenCalled();
		expect(db.auditLog.count).toHaveBeenCalledWith({
			where: { organizationId: "org1" },
		});
	});
});

describe("searchAuditLogs", () => {
	it("scopes organization searches to organizationId, case-insensitive", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);

		await searchAuditLogs("Invite", { organizationId: "org1" });

		expect(db.member.findMany).not.toHaveBeenCalled();
		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					organizationId: "org1",
					eventId: { contains: "Invite", mode: "insensitive" },
				},
			}),
		);
	});

	it("scopes user searches to userId", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);

		await searchAuditLogs("sign", { userId: "u1" }, { action: "auth" });

		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					userId: "u1",
					eventId: {
						contains: "sign",
						startsWith: "auth.",
						mode: "insensitive",
					},
				},
			}),
		);
	});
});

describe("listAuditLogDates", () => {
	const since = new Date("2026-10-15T00:00:00Z");

	it("selects only eventId + createdAt for an org since the cutoff", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);

		await listAuditLogDates({ organizationId: "org1", since });

		expect(db.auditLog.findMany).toHaveBeenCalledWith({
			where: { organizationId: "org1", createdAt: { gte: since } },
			select: { eventId: true, createdAt: true },
			orderBy: [{ createdAt: "desc" }, { id: "desc" }],
			take: 5000,
		});
	});

	it("scopes to userId and honours take", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);

		await listAuditLogDates({ userId: "u1", since, take: 10 });

		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { userId: "u1", createdAt: { gte: since } },
				take: 10,
			}),
		);
	});

	it("refuses to run without an owner (no cross-tenant series)", () => {
		expect(() =>
			listAuditLogDates({ since } as unknown as Parameters<
				typeof listAuditLogDates
			>[0]),
		).toThrow(/userId or organizationId/);
		expect(db.auditLog.findMany).not.toHaveBeenCalled();
	});
});

// QA B5-7: the org chart reads the org log through the audit-log filters
// (`orgAuditScope`), as the feed does.
describe("listFilteredAuditLogDates", () => {
	const from = new Date("2026-10-15T00:00:00Z");

	it("applies the audit-log filters and selects only eventId + createdAt", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([
			{ eventId: "org.updated", createdAt: from },
		] as never);

		const rows = await listFilteredAuditLogDates({
			organizationId: "org1",
			from,
			scopes: ["org", null],
			withoutImpersonation: true,
			withoutApiNet: true,
			excludeEventIds: ["auth.session.created"],
		});

		const args = vi.mocked(db.auditLog.findMany).mock.calls[0]?.[0];
		expect(args).toMatchObject({
			select: { eventId: true, createdAt: true },
			orderBy: [{ createdAt: "desc" }, { id: "desc" }],
			take: 5000,
		});
		expect(args?.where).toEqual(
			auditLogWhere({
				organizationId: "org1",
				from,
				scopes: ["org", null],
				withoutImpersonation: true,
				withoutApiNet: true,
				excludeEventIds: ["auth.session.created"],
			}),
		);
		expect(rows).toEqual([
			{ eventId: "org.updated", action: "org.updated", createdAt: from },
		]);
	});

	it("refuses to run without an organization (no cross-tenant series)", () => {
		expect(() =>
			listFilteredAuditLogDates({ from } as unknown as Parameters<
				typeof listFilteredAuditLogDates
			>[0]),
		).toThrow(/organizationId/);
		expect(db.auditLog.findMany).not.toHaveBeenCalled();
	});
});

describe("prismaAuditSink", () => {
	it("persists organizationId from the audit event", async () => {
		await prismaAuditSink.record({
			action: "organization.invite",
			userId: "u1",
			organizationId: "org1",
		});

		expect(db.auditLog.create).toHaveBeenCalledWith({
			data: expect.objectContaining({ organizationId: "org1" }),
		});
	});
});

describe("deleteAuditLogsBefore", () => {
	const cutoff = new Date("2026-01-01T00:00:00Z");

	const selectWhere = () =>
		vi.mocked(db.auditLog.findMany).mock.calls[0]?.[0]?.where;

	beforeEach(() => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([
			{ id: "a" },
			{ id: "b" },
		] as never);
		vi.mocked(db.auditLog.deleteMany).mockResolvedValue({ count: 2 } as never);
	});

	it("deletes in id batches, never one unbounded statement", async () => {
		await expect(deleteAuditLogsBefore(cutoff)).resolves.toEqual({ count: 2 });
		expect(selectWhere()).toEqual({ createdAt: { lt: cutoff } });
		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ select: { id: true }, take: 5000 }),
		);
		expect(db.auditLog.deleteMany).toHaveBeenCalledWith({
			where: { id: { in: ["a", "b"] } },
		});
	});

	it("limits the delete to one organization", async () => {
		await deleteAuditLogsBefore(cutoff, { organizationId: "org1" });
		expect(selectWhere()).toEqual({
			createdAt: { lt: cutoff },
			organizationId: "org1",
		});
	});

	it("limits the delete to rows without an organization, by scope and without expiry", async () => {
		await deleteAuditLogsBefore(cutoff, {
			organizationId: null,
			scopes: ["system", null],
			withoutExpiry: true,
		});
		expect(selectWhere()).toEqual({
			createdAt: { lt: cutoff },
			organizationId: null,
			expiresAt: null,
			OR: [{ scope: { in: ["system"] } }, { scope: null }],
		});
	});
});

describe("deleteExpiredAuditLogs", () => {
	it("deletes rows whose stored expiry has passed", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);
		const now = new Date("2026-06-01T00:00:00Z");
		await deleteExpiredAuditLogs(now);
		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { expiresAt: { lt: now } } }),
		);
	});
});

describe("listAuditLogOrganizationIdsBefore", () => {
	it("groups by organization instead of fetching rows", async () => {
		const cutoff = new Date("2026-01-01T00:00:00Z");
		vi.mocked(db.auditLog.groupBy).mockResolvedValue([
			{ organizationId: "org1" },
			{ organizationId: "org2" },
		] as never);
		await expect(listAuditLogOrganizationIdsBefore(cutoff)).resolves.toEqual([
			"org1",
			"org2",
		]);
		expect(db.auditLog.groupBy).toHaveBeenCalledWith({
			by: ["organizationId"],
			where: {
				organizationId: { not: null },
				expiresAt: null,
				createdAt: { lt: cutoff },
			},
		});
	});
});

describe("listAuditLogsPage (keyset cursor)", () => {
	const row = (id: string, at: string) => ({
		id,
		eventId: "org.updated",
		createdAt: new Date(at),
	});

	it("returns a page plus a cursor when there are more rows", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([
			row("c", "2026-03-03T00:00:00Z"),
			row("b", "2026-03-02T00:00:00Z"),
			row("a", "2026-03-01T00:00:00Z"),
		] as never);
		const page = await listAuditLogsPage({ organizationId: "org1", take: 2 });
		expect(page.items.map((item) => item.id)).toEqual(["c", "b"]);
		expect(page.items[0]?.action).toBe("org.updated");
		expect(page.nextCursor).toEqual(expect.any(String));
		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				take: 3,
				orderBy: [{ createdAt: "desc" }, { id: "desc" }],
				include: { user: { select: { id: true, email: true, name: true } } },
			}),
		);
	});

	it("continues strictly after the cursor row", async () => {
		const cursor = encodeAuditCursor(row("b", "2026-03-02T00:00:00Z"));
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);
		const page = await listAuditLogsPage({ organizationId: "org1", cursor });
		expect(page.nextCursor).toBeNull();
		const where = vi.mocked(db.auditLog.findMany).mock.calls[0]?.[0]?.where;
		expect(where).toEqual({
			AND: [
				{ organizationId: "org1" },
				{
					OR: [
						{ createdAt: { lt: new Date("2026-03-02T00:00:00Z") } },
						{
							createdAt: new Date("2026-03-02T00:00:00Z"),
							id: { lt: "b" },
						},
					],
				},
			],
		});
	});

	it("filters categories by column, and rows without one by their (legacy) event ids", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);
		await listAuditLogsPage({ categories: ["invitations"] });
		const where = vi.mocked(db.auditLog.findMany).mock.calls[0]?.[0]?.where;
		const [filter] = (where as { AND: [{ OR: unknown[] }] }).AND;
		expect(filter.OR[0]).toEqual({ category: { in: ["invitations"] } });
		expect(filter.OR[1]).toMatchObject({ category: null });
		const legacyIds = JSON.stringify(filter.OR[1]);
		expect(legacyIds).toContain('"org.invite"');
		expect(legacyIds).toContain('"org.invitation.created"');
	});

	it("matches legacy ids for an exact event filter and hides excluded events", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);
		await listAuditLogsPage({
			organizationId: "org1",
			action: "org.created",
			excludeEventIds: ["auth.session.created"],
		});
		const where = vi.mocked(db.auditLog.findMany).mock.calls[0]?.[0]?.where;
		expect(where).toEqual({
			organizationId: "org1",
			AND: [
				{ eventId: { in: ["org.created", "org.create"] } },
				{
					eventId: {
						notIn: ["auth.session.created", "auth.session_created"],
					},
				},
			],
		});
	});

	// QA B4-4: the dashboard feed reads the org log through the audit log's
	// own filters — still without the generic `api.<procedure>` rows.
	it("leaves out the api.* safety-net rows with withoutApiNet", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);
		await listAuditLogsPage({ organizationId: "org1", withoutApiNet: true });
		const where = vi.mocked(db.auditLog.findMany).mock.calls[0]?.[0]?.where;
		expect(where).toEqual({
			organizationId: "org1",
			AND: [{ NOT: { eventId: { startsWith: "api." } } }],
		});
	});
});

describe("org audit window (since)", () => {
	const since = new Date("2026-01-01T00:00:00Z");

	it("findAuditLogsByOrg only returns rows inside the window", async () => {
		vi.mocked(db.auditLog.findMany).mockResolvedValueOnce([] as never);
		await findAuditLogsByOrg("org1", { since });
		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { organizationId: "org1", createdAt: { gte: since } },
			}),
		);
	});

	it("countAuditLogsByOrg counts the same window", async () => {
		await countAuditLogsByOrg("org1", { action: "member", since });
		expect(db.auditLog.count).toHaveBeenCalledWith({
			where: {
				organizationId: "org1",
				eventId: { startsWith: "member." },
				createdAt: { gte: since },
			},
		});
	});
});
