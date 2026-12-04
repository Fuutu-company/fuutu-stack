import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	createAuditLogs,
	deleteAuditLogsBefore,
	deleteExpiredAuditLogs,
	listAuditLogsPage,
} from "../../prisma/queries/audit-log";

// Requires a migrated database. process.env.RUN_DB_TESTS is a deliberate
// test-flag exception to the no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)("audit log (integration)", () => {
	const runId = randomUUID();
	const orgId = `it_audit_org_${runId}`;
	const DAY = 24 * 60 * 60 * 1000;

	afterAll(async () => {
		await db.auditLog.deleteMany({ where: { organizationId: orgId } });
	});

	it("pages newest-first by cursor without gaps or repeats, ties included", async () => {
		const base = Date.now() - 1000;
		await createAuditLogs(
			Array.from({ length: 25 }, (_, i) => ({
				eventId: "org.updated",
				category: "organizations",
				scope: "org",
				organizationId: orgId,
				// Pairs share a timestamp — the id breaks the tie.
				createdAt: new Date(base - Math.floor(i / 2) * 1000),
			})),
		);
		const seen: string[] = [];
		let cursor: string | null = null;
		do {
			const page: Awaited<ReturnType<typeof listAuditLogsPage>> =
				await listAuditLogsPage({ organizationId: orgId, cursor, take: 10 });
			seen.push(...page.items.map((item) => item.id));
			cursor = page.nextCursor;
		} while (cursor);
		expect(seen).toHaveLength(25);
		expect(new Set(seen).size).toBe(25);
		const rows = await db.auditLog.findMany({
			where: { organizationId: orgId },
			orderBy: [{ createdAt: "desc" }, { id: "desc" }],
			select: { id: true },
		});
		expect(seen).toEqual(rows.map((row) => row.id));
	});

	it("keeps rows of an organization id that does not exist (no foreign key)", async () => {
		const count = await db.auditLog.count({ where: { organizationId: orgId } });
		expect(count).toBe(25);
	});

	it("deletes rows whose stored expiry has passed, and only those", async () => {
		await createAuditLogs([
			{
				eventId: "auth.sign_in.failed",
				scope: "system",
				organizationId: orgId,
				expiresAt: new Date(Date.now() - DAY),
			},
			{
				eventId: "auth.sign_in.failed",
				scope: "system",
				organizationId: orgId,
				expiresAt: new Date(Date.now() + DAY),
			},
		]);
		await deleteExpiredAuditLogs();
		const left = await db.auditLog.findMany({
			where: { organizationId: orgId, eventId: "auth.sign_in.failed" },
			select: { expiresAt: true },
		});
		expect(left).toHaveLength(1);
		expect(left[0]?.expiresAt?.getTime()).toBeGreaterThan(Date.now());
	});

	it("deletes an organization's old rows without stored expiry in batches", async () => {
		await createAuditLogs([
			{
				eventId: "org.created",
				scope: "org",
				organizationId: orgId,
				createdAt: new Date(Date.now() - 400 * DAY),
			},
		]);
		const result = await deleteAuditLogsBefore(
			new Date(Date.now() - 365 * DAY),
			{ organizationId: orgId, withoutExpiry: true },
		);
		expect(result.count).toBe(1);
	});
});
