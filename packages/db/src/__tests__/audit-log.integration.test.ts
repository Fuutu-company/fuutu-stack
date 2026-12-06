import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	clearAuditLogPiiBefore,
	createAuditLog,
	createAuditLogs,
	deleteAuditLogsBefore,
	deleteExpiredAuditLogs,
	eraseAuditPersonalData,
	listAuditLogsPage,
} from "../../prisma/queries/audit-log";

// Requires a migrated database. process.env.RUN_DB_TESTS is a deliberate
// test-flag exception to the no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)("audit log (integration)", () => {
	const runId = randomUUID();
	const orgId = `it_audit_org_${runId}`;
	const DAY = 24 * 60 * 60 * 1000;

	afterAll(async () => {
		await db.auditLog.deleteMany({
			where: {
				organizationId: {
					in: [orgId, `${orgId}_erase`, `${orgId}_gone`, `${orgId}_late`],
				},
			},
		});
		await db.user.deleteMany({
			where: { id: { startsWith: `it_audit_user_${runId}` } },
		});
	});

	/**
	 * Regression (security review #2): an invitee's email stored in org
	 * rows had no erasure path.
	 */
	it("erases one person's email and id from labels, details and changes", async () => {
		const eraseOrgId = `${orgId}_erase`;
		const email = `Erase.${runId}@Example.com`;
		const userId = `it_user_${runId}`;
		await createAuditLogs([
			{
				eventId: "org.invitation.created",
				organizationId: eraseOrgId,
				targetType: "invitation",
				targetId: "inv_1",
				metadata: { role: "admin", targetLabel: email.toLowerCase() },
			},
			{
				eventId: "admin.user.update",
				organizationId: eraseOrgId,
				metadata: {
					targetUserId: userId,
					reason: "ticket",
					changes: { email: { from: email, to: "new@example.com" } },
				},
			},
			{
				eventId: "org.invitation.created",
				organizationId: eraseOrgId,
				metadata: { role: "member", targetLabel: `x${email}` },
			},
		]);
		// The preview counts the same rows and writes nothing.
		const preview = await eraseAuditPersonalData(
			{ email, userId },
			{ dryRun: true },
		);
		expect(preview.rows).toBe(2);
		const { rows } = await eraseAuditPersonalData({ email, userId });
		expect(rows).toBe(2);
		const stored = await db.auditLog.findMany({
			where: { organizationId: eraseOrgId, eventId: { not: "org.updated" } },
			orderBy: { createdAt: "asc" },
			select: { metadata: true, targetId: true },
		});
		const text = JSON.stringify(stored);
		expect(text).not.toContain(email.toLowerCase());
		expect(text).not.toContain(userId);
		expect(stored.map((row) => row.metadata)).toContainEqual({ role: "admin" });
		expect(stored.map((row) => row.metadata)).toContainEqual({
			reason: "ticket",
		});
		// A different address that only contains it is untouched.
		expect(text).toContain(`x${email}`);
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

	it("filters by category, rows from before the catalog included, and leaves out impersonation", async () => {
		const legacyOrg = `${orgId}_cat`;
		await createAuditLogs([
			{
				eventId: "org.member.removed",
				category: "members",
				scope: "org",
				organizationId: legacyOrg,
			},
			// Written before the catalog columns existed: legacy id, no category.
			{ eventId: "org.invite", organizationId: legacyOrg },
			{ eventId: "auth.session_created", organizationId: legacyOrg },
			{
				eventId: "org.updated",
				category: "organizations",
				scope: "org",
				organizationId: legacyOrg,
				impersonatorId: "admin-1",
			},
		]);
		const ids = async (filters: Parameters<typeof listAuditLogsPage>[0]) =>
			(await listAuditLogsPage({ organizationId: legacyOrg, ...filters })).items
				.map((item) => item.eventId)
				.sort();
		expect(await ids({ categories: ["members", "invitations"] })).toEqual([
			"org.invite",
			"org.member.removed",
		]);
		expect(await ids({ categories: ["auth"] })).toEqual([
			"auth.session_created",
		]);
		expect(await ids({ withoutImpersonation: true })).not.toContain(
			"org.updated",
		);
		await db.auditLog.deleteMany({ where: { organizationId: legacyOrg } });
	});

	it("keeps rows of an organization id that does not exist (no foreign key)", async () => {
		const count = await db.auditLog.count({ where: { organizationId: orgId } });
		expect(count).toBe(25);
	});

	/**
	 * Regression (QA B4-2): the writer flushes after the request, so the
	 * event of an account deleted in it (self-deletion, cleanup) arrives
	 * after the user row is gone. `userId` references the user: the insert
	 * failed with a foreign-key error and took the whole batch with it.
	 */
	it("writes events of a deleted actor without the user reference, and keeps the batch", async () => {
		const goneOrgId = `${orgId}_gone`;
		const newUser = (suffix: string) =>
			db.user.create({
				data: {
					id: `it_audit_user_${runId}_${suffix}`,
					name: "Audit Test User",
					email: `it-audit-${runId}-${suffix}@example.com`,
				},
			});
		const gone = await newUser("gone");
		const alive = await newUser("alive");
		await db.user.delete({ where: { id: gone.id } });

		await createAuditLogs([
			{
				eventId: "user.deleted",
				organizationId: goneOrgId,
				actorType: "user",
				actorId: gone.id,
				userId: gone.id,
			},
			{
				eventId: "org.updated",
				organizationId: goneOrgId,
				actorType: "user",
				actorId: alive.id,
				userId: alive.id,
			},
		]);
		await createAuditLog({
			eventId: "org.member.removed",
			organizationId: goneOrgId,
			actorType: "user",
			actorId: gone.id,
			userId: gone.id,
		});

		const rows = await db.auditLog.findMany({
			where: { organizationId: goneOrgId },
			select: { eventId: true, userId: true, actorId: true },
			orderBy: { eventId: "asc" },
		});
		expect(rows).toEqual([
			{ eventId: "org.member.removed", userId: null, actorId: gone.id },
			{ eventId: "org.updated", userId: alive.id, actorId: alive.id },
			{ eventId: "user.deleted", userId: null, actorId: gone.id },
		]);
	});

	/**
	 * Regression (QA B5-6): the account deletion erases the account from
	 * the rows written so far (`eraseAuditPersonalData` after a flush);
	 * an event that arrives after it kept the account id in its details.
	 * It ends up as the account's earlier rows: no user reference, the
	 * account id gone from its details, `actorId` kept (ids stay — see
	 * `scrubAuditMetadata`; a pseudonymizing identity mode already hashed
	 * it at write time).
	 */
	it("a late event of a deleted actor ends up as its rows erased on deletion", async () => {
		const lateOrgId = `${orgId}_late`;
		const user = await db.user.create({
			data: {
				id: `it_audit_user_${runId}_late`,
				name: "Audit Test User",
				email: `it-audit-${runId}-late@example.com`,
			},
		});
		const event = (eventId: string) => ({
			eventId,
			organizationId: lateOrgId,
			actorType: "user",
			actorId: user.id,
			userId: user.id,
			targetType: "member",
			targetId: `mem_${runId}`,
			metadata: { memberUserId: user.id, role: "member" },
		});

		// Written before the deletion — then what the deletion does to it.
		await createAuditLog(event("org.member.left"));
		await db.user.delete({ where: { id: user.id } });
		await eraseAuditPersonalData({ email: user.email, userId: user.id });
		// Flushed after the deletion.
		await createAuditLogs([event("org.member.removed")]);

		const rows = await db.auditLog.findMany({
			where: { organizationId: lateOrgId },
			select: {
				eventId: true,
				userId: true,
				actorId: true,
				targetId: true,
				metadata: true,
			},
			orderBy: { eventId: "asc" },
		});
		const erased = {
			userId: null,
			actorId: user.id,
			targetId: `mem_${runId}`,
			metadata: { role: "member" },
		};
		expect(rows).toEqual([
			{ eventId: "org.member.left", ...erased },
			{ eventId: "org.member.removed", ...erased },
		]);
	});

	// Review D4: after piiDays the row stays, its personal data goes.
	it("scrubs IP, user agent, personal details and personal labels of old rows", async () => {
		const piiOrgId = `${orgId}_erase`;
		const old = new Date(Date.now() - 100 * DAY);
		await createAuditLogs([
			{
				eventId: "org.invitation.created",
				organizationId: piiOrgId,
				targetType: "invitation",
				targetId: "inv_pii",
				ip: "203.0.113.7",
				userAgent: "UA/1",
				metadata: { role: "admin", targetLabel: "invitee@example.com" },
				createdAt: old,
			},
			{
				eventId: "auth.sign_in.failed",
				organizationId: piiOrgId,
				ip: "203.0.113.8",
				metadata: { method: "email", identifierHash: "abc" },
				createdAt: old,
			},
			{
				eventId: "org.updated",
				organizationId: piiOrgId,
				targetType: "organization",
				targetId: piiOrgId,
				ip: "203.0.113.9",
				metadata: { targetLabel: "Acme", targetUserId: "u_keep" },
				createdAt: new Date(),
			},
		]);
		await clearAuditLogPiiBefore(new Date(Date.now() - 90 * DAY), {
			metadataKeys: ["identifierHash"],
			labelTargetTypes: ["invitation"],
		});
		const rows = await db.auditLog.findMany({
			where: { organizationId: piiOrgId, ip: { not: undefined } },
			select: { eventId: true, ip: true, userAgent: true, metadata: true },
		});
		const byEvent = Object.fromEntries(rows.map((r) => [r.eventId, r]));
		expect(byEvent["org.invitation.created"]).toMatchObject({
			ip: null,
			userAgent: null,
			metadata: { role: "admin" },
		});
		expect(byEvent["auth.sign_in.failed"]).toMatchObject({
			ip: null,
			metadata: { method: "email" },
		});
		// Newer than the cutoff: untouched.
		expect(byEvent["org.updated"]).toMatchObject({
			ip: "203.0.113.9",
			metadata: { targetLabel: "Acme", targetUserId: "u_keep" },
		});
		expect(JSON.stringify(rows)).not.toMatch(/invitee@|"abc"/);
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
