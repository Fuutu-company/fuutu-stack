import { type AuditLogFilters, listAuditLogsPage } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { adminProcedure, systemAdminProcedure } from "../../../orpc/procedures";
import {
	auditLogFilters,
	auditLogQueryInput,
	auditLogsToCsv,
	collectAuditLogs,
	toAuditLogView,
} from "../../audit-logs/shared";
import { recordAdminAction } from "../audit";
import { adminIdSchema } from "../shared";

/** System admins read every row, with IP and user agent. */
const FULL = { showIp: true, showUserAgent: true };

const adminFilterInput = auditLogQueryInput.extend({
	scopes: z
		.array(z.enum(["system", "org", "user"]))
		.max(3)
		.optional(),
	actionPrefix: z.string().min(1).max(100).optional(),
	targetUserId: adminIdSchema.optional(),
	targetOrganizationId: adminIdSchema.optional(),
	organizationId: adminIdSchema.optional(),
});
type AdminFilterInput = z.infer<typeof adminFilterInput>;

const toFilters = (input: AdminFilterInput): AuditLogFilters => ({
	...auditLogFilters(input),
	scopes: input.scopes,
	actionPrefix: input.actionPrefix,
	targetUserId: input.targetUserId,
	targetOrganizationId: input.targetOrganizationId,
	organizationId: input.organizationId,
});

export const auditLogFeedProcedure = adminProcedure
	.use(createRateLimitMiddleware({ endpoint: "adminRead" }))
	.route({
		method: "GET",
		path: "/admin/audit-logs/feed",
		tags: ["Admin"],
		summary: "Audit log feed",
		description:
			"Every audit row, newest first, paged with `cursor` (constant cost at any depth, no total count). Filter by category, scope, outcome, actor, event (exact, domain or prefix), target and date. Admin-only.",
	})
	.input(adminFilterInput)
	.handler(async ({ input }) => {
		const page = await listAuditLogsPage({
			...toFilters(input),
			cursor: input.cursor,
			take: input.take,
		});
		return {
			items: page.items.map((row) => toAuditLogView(row, FULL)),
			nextCursor: page.nextCursor,
		};
	});

export const exportAuditLogsProcedure = systemAdminProcedure(
	PERMISSIONS.VIEW_ADMIN,
)
	.use(createRateLimitMiddleware({ endpoint: "auditExport" }))
	.route({
		method: "POST",
		path: "/admin/audit-logs/export",
		tags: ["Admin"],
		summary: "Export audit logs",
		description:
			"The rows matching the filters as CSV (at most 10,000, newest first; `truncated` says when more matched). Recorded as `admin.audit_logs.export`. Admin-only.",
	})
	.input(adminFilterInput.omit({ cursor: true, take: true }))
	.handler(async ({ input, context }) => {
		const { rows, truncated } = await collectAuditLogs(
			toFilters({ ...input, take: 0 }),
		);
		await recordAdminAction(context, {
			action: "admin.audit_logs.export",
			...(input.targetUserId ? { targetUserId: input.targetUserId } : {}),
			...(input.targetOrganizationId
				? { targetOrganizationId: input.targetOrganizationId }
				: {}),
		});
		return {
			csv: auditLogsToCsv(rows.map((row) => toAuditLogView(row, FULL))),
			rows: rows.length,
			truncated,
		};
	});
