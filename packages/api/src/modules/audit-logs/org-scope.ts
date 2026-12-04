import type { AuditLogFilters } from "@fuutu/db";
import { getActiveAuditConfig, orgAuditVisibleDays } from "@fuutu/logs";
import { getOrgEntitlement } from "@fuutu/payments";
import { ORPCError } from "@orpc/server";
import type { AuditLogPrivacy } from "./shared";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What an organization's admins may read of its audit log: its rows only,
 * within the plan's window (`LIMITS[plan].auditLogDays`), without member
 * sign-ins or what support did while impersonating when
 * `auditConfig.privacy.org` says so. A plan without audit logs answers
 * PAYMENT_REQUIRED.
 */
export async function orgAuditScope(
	organizationId: string,
	requested: Pick<AuditLogFilters, "from">,
): Promise<{ filters: AuditLogFilters; privacy: AuditLogPrivacy }> {
	const { limits } = await getOrgEntitlement(organizationId);
	const visibleDays = orgAuditVisibleDays(limits.auditLogDays);
	if (visibleDays === false) {
		throw new ORPCError("PAYMENT_REQUIRED", {
			message: "Audit logs are not included in this plan",
		});
	}
	const windowStart =
		visibleDays === null
			? undefined
			: new Date(Date.now() - visibleDays * DAY_MS);
	const from =
		windowStart && requested.from
			? new Date(Math.max(windowStart.getTime(), requested.from.getTime()))
			: (requested.from ?? windowStart);
	const { org } = getActiveAuditConfig().privacy;
	return {
		filters: {
			organizationId,
			from,
			withoutImpersonation: true,
			excludeEventIds: org.showMemberSessions
				? undefined
				: ["auth.session.created"],
		},
		privacy: { showIp: org.showIp, showUserAgent: org.showUserAgent },
	};
}
