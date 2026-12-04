/**
 * Audit-log configuration — owned by @fuutu/logs. Edit the values here;
 * never fork call sites. Sinks stay env-driven (`LOG_AUDIT_SINK`,
 * `logsConfig.auditSinks`).
 */

/** A plan limit as `LIMITS[plan].auditLogDays` declares it. */
export type AuditLogDaysLimit = number | false | "unlimited";

export type AuditRetentionConfig = {
	/** Rows without an organization (sign-ups, support actions, user-scoped events). `null` = keep forever. */
	systemDays: number | null;
	/** Organization rows on a plan with `auditLogDays: false` — kept for support/security, not shown to the org. `null` = keep forever. */
	orgFallbackDays: number | null;
	/** Organization rows on a plan with `auditLogDays: "unlimited"`. `null` = really keep forever. */
	unlimitedCapDays: number | null;
};

export type AuditConfig = {
	retention: AuditRetentionConfig;
};

export const auditConfig = {
	retention: {
		systemDays: 365,
		orgFallbackDays: 30,
		unlimitedCapDays: 730,
	},
} satisfies AuditConfig;

/**
 * How long an organization's audit rows are kept on a plan — days, or
 * `null` for "never delete". `"unlimited"` is capped by
 * `retention.unlimitedCapDays`; `false` (plan without audit logs) uses
 * `retention.orgFallbackDays`.
 */
export function orgAuditRetentionDays(
	limit: AuditLogDaysLimit,
	retention: AuditRetentionConfig = auditConfig.retention,
): number | null {
	if (limit === "unlimited") return retention.unlimitedCapDays;
	if (limit === false) return retention.orgFallbackDays;
	return limit;
}

/**
 * How far back an organization may read its own audit log — days, or
 * `null` for no limit. `false` = the plan has no audit log (gate the page).
 */
export function orgAuditVisibleDays(
	limit: AuditLogDaysLimit,
	retention: AuditRetentionConfig = auditConfig.retention,
): number | null | false {
	if (limit === false) return false;
	return orgAuditRetentionDays(limit, retention);
}
