import { listAuditLogsPage } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { requireOrgPermissionAccess } from "../../../orpc/org-access";
import { protectedProcedure } from "../../../orpc/procedures";
import { orgAuditScope } from "../org-scope";
import { auditLogFilters, auditLogQueryInput, toAuditLogView } from "../shared";

export const listOrgAuditLogsProcedure = protectedProcedure
	.route({
		method: "GET",
		path: "/organizations/{organizationId}/audit-logs",
		tags: ["Audit logs"],
		summary: "List organization audit logs",
		description:
			"The organization's audit log, newest first, within its plan's window. Filter by category, outcome, actor, event and date; page with `cursor` (`nextCursor` of the previous page). Requires `audit-log:view`.",
	})
	.input(auditLogQueryInput.extend({ organizationId: z.string().min(1) }))
	.handler(async ({ input, context }) => {
		await requireOrgPermissionAccess(
			input.organizationId,
			context.user.id,
			PERMISSIONS.AUDIT_LOG.VIEW,
			context,
		);
		const scope = await orgAuditScope(input.organizationId, input);
		const page = await listAuditLogsPage({
			...auditLogFilters(input),
			...scope.filters,
			cursor: input.cursor,
			take: input.take,
		});
		return {
			items: page.items.map((row) => toAuditLogView(row, scope.privacy)),
			nextCursor: page.nextCursor,
		};
	});
