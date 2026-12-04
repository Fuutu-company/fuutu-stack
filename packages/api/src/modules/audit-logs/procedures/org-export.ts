import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { audited, recordAudit } from "../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { requireOrgPermissionAccess } from "../../../orpc/org-access";
import {
	denyImpersonation,
	protectedProcedure,
	sessionOnly,
} from "../../../orpc/procedures";
import { orgAuditScope, toOrgAuditLogViews } from "../org-scope";
import {
	auditLogFilters,
	auditLogQueryInput,
	auditLogsToCsv,
	collectAuditLogs,
} from "../shared";

export const exportOrgAuditLogsProcedure = protectedProcedure
	.use(denyImpersonation)
	.use(sessionOnly)
	.use(createRateLimitMiddleware({ endpoint: "auditExport" }))
	.route({
		method: "POST",
		path: "/organizations/{organizationId}/audit-logs/export",
		tags: ["Audit logs"],
		summary: "Export organization audit logs",
		description:
			"The rows matching the filters as CSV (at most 10,000, newest first; `truncated` says when more matched). Recorded as `audit.exported`. Requires `audit-log:view`.",
	})
	.input(
		auditLogQueryInput
			.omit({ cursor: true, take: true })
			.extend({ organizationId: z.string().min(1) }),
	)
	.use(audited.delegated("audit.exported", "handler — the row count"))
	.handler(async ({ input, context }) => {
		await requireOrgPermissionAccess(
			input.organizationId,
			context.user.id,
			PERMISSIONS.AUDIT_LOG.VIEW,
			context,
		);
		const scope = await orgAuditScope(input.organizationId, input);
		const { rows, truncated } = await collectAuditLogs({
			...auditLogFilters({ ...input, take: 0 }),
			...scope.filters,
		});
		const csv = auditLogsToCsv(
			await toOrgAuditLogViews(input.organizationId, rows, scope.privacy),
		);
		await recordAudit(context, "audit.exported", {
			organizationId: input.organizationId,
			metadata: { format: "csv", rows: rows.length },
		});
		return { csv, rows: rows.length, truncated };
	});
