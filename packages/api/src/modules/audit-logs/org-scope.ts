import {
	type AuditLogFilters,
	type listAuditLogsPage,
	listOrganizationMemberUserIds,
} from "@fuutu/db";
import {
	type AuditLogDaysLimit,
	getActiveAuditConfig,
	orgAuditVisibleDays,
} from "@fuutu/logs";
import { getOrgEntitlement } from "@fuutu/payments";
import { ORPCError } from "@orpc/server";
import {
	type AuditLogPrivacy,
	type AuditLogView,
	toAuditLogView,
} from "./shared";

type Row = Awaited<ReturnType<typeof listAuditLogsPage>>["items"][number];

const HIDDEN: AuditLogPrivacy = { showIp: false, showUserAgent: false };

const DAY_MS = 24 * 60 * 60 * 1000;

export type OrgAuditScope = {
	filters: AuditLogFilters;
	privacy: AuditLogPrivacy;
};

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
): Promise<OrgAuditScope> {
	const { limits } = await getOrgEntitlement(organizationId);
	const scope = orgAuditScopeForPlan(
		organizationId,
		limits.auditLogDays,
		requested,
	);
	if (!scope) {
		throw new ORPCError("PAYMENT_REQUIRED", {
			message: "Audit logs are not included in this plan",
		});
	}
	return scope;
}

/**
 * `orgAuditScope` for a plan's `auditLogDays` the caller already holds
 * (the dashboard feed) — `null` when the plan has no audit log.
 */
export function orgAuditScopeForPlan(
	organizationId: string,
	auditLogDays: AuditLogDaysLimit,
	requested: Pick<AuditLogFilters, "from">,
): OrgAuditScope | null {
	const visibleDays = orgAuditVisibleDays(auditLogDays);
	if (visibleDays === false) return null;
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
			// Never a system-only row, even when it names this organization.
			scopes: ["org", null],
			from,
			withoutImpersonation: true,
			excludeEventIds: org.showMemberSessions
				? undefined
				: ["auth.session.created"],
		},
		privacy: { showIp: org.showIp, showUserAgent: org.showUserAgent },
	};
}

/**
 * Rows as an organization's admins see them: `privacy.org` applies, and IP
 * and user agent only on rows whose acting user is a member right now —
 * never an outsider's (an invitee who rejected, a removed member, support
 * staff on a generic row). A user target shows its current name and email
 * only while that person is a member; anyone else (a removed member, any
 * id a mapper named) is a "former member" — the org log is no lookup of
 * accounts by id.
 */
export async function toOrgAuditLogViews(
	organizationId: string,
	rows: readonly Row[],
	privacy: AuditLogPrivacy,
): Promise<AuditLogView[]> {
	const wantsClientData = privacy.showIp || privacy.showUserAgent;
	const ids = new Set<string>();
	for (const row of rows) {
		if (wantsClientData && row.userId) ids.add(row.userId);
		if (row.targetUser) ids.add(row.targetUser.id);
	}
	// One query for actors and targets of the page.
	const members =
		ids.size > 0
			? await listOrganizationMemberUserIds(organizationId, [...ids])
			: new Set<string>();
	return rows.map((row) =>
		toAuditLogView(
			{
				...row,
				targetUser:
					row.targetUser && members.has(row.targetUser.id)
						? row.targetUser
						: null,
			},
			row.userId && members.has(row.userId) ? privacy : HIDDEN,
			{ formerTargetUser: !!row.targetUser && !members.has(row.targetUser.id) },
		),
	);
}
