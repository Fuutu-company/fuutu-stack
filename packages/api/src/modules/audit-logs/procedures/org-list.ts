import { listAuditLogsPage } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { AUDIT_READ_SCOPE } from "../../../api-key-scopes";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { requireOrgPermissionAccess } from "../../../orpc/org-access";
import {
	denyImpersonation,
	protectedProcedure,
	requireApiKeyScope,
} from "../../../orpc/procedures";
import { orgAuditScope, toOrgAuditLogViews } from "../org-scope";
import { auditLogFilters, auditLogQueryInput } from "../shared";

/**
 * Who may read: org members with `audit-log:view` in their own session, or
 * an API key that lists `audit:read` explicitly. Never support staff while
 * impersonating (the log shows members' IPs and sign-ins).
 */
export const listOrgAuditLogsProcedure = protectedProcedure
	.use(denyImpersonation)
	.use(requireApiKeyScope(AUDIT_READ_SCOPE))
	.use(createRateLimitMiddleware({ endpoint: "auditRead" }))
	.route({
		method: "GET",
		path: "/organizations/{organizationId}/audit-logs",
		tags: ["Audit logs"],
		summary: "List organization audit logs",
		description:
			"The organization's audit log, newest first, within its plan's window. Filter by category, outcome, actor, event and date; page with `cursor` (`nextCursor` of the previous page). Requires `audit-log:view`; an API key also needs the `audit:read` scope. IP and user agent only on rows of current members.",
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
			items: await toOrgAuditLogViews(
				input.organizationId,
				page.items,
				scope.privacy,
			),
			nextCursor: page.nextCursor,
		};
	});
