/**
 * Audit-log configuration — owned by @fuutu/logs. Edit the values here;
 * never fork call sites. Sinks stay env-driven (`LOG_AUDIT_SINK`,
 * `logsConfig.auditSinks`).
 */

/** A plan limit as `LIMITS[plan].auditLogDays` declares it. */
export type AuditLogDaysLimit = number | false | "unlimited";

export type AuditRetentionConfig = {
	/** Rows without an organization (sign-ups, support actions, user-scoped events), and the minimum storage for every organization row whatever its plan shows. `null` = keep forever. */
	systemDays: number | null;
	/** Organization rows on a plan with `auditLogDays: false` — kept for support/security, not shown to the org. Never below `systemDays`. `null` = keep forever. */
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

/** The longer of two windows; `null` ("keep forever") always wins. */
function longerWindow(a: number | null, b: number | null): number | null {
	if (a === null || b === null) return null;
	return Math.max(a, b);
}

/**
 * How long an organization's audit rows are STORED — days, or `null` for
 * "never delete". Never shorter than `retention.systemDays`: a downgrade,
 * a cancelled or past_due subscription must not delete the org's history.
 * The plan only limits what the org can see (`orgAuditVisibleDays`).
 * `"unlimited"` is capped by `retention.unlimitedCapDays`; `false` (plan
 * without audit logs) uses `retention.orgFallbackDays`.
 */
export function orgAuditRetentionDays(
	limit: AuditLogDaysLimit,
	retention: AuditRetentionConfig = auditConfig.retention,
): number | null {
	const planDays =
		limit === "unlimited"
			? retention.unlimitedCapDays
			: limit === false
				? retention.orgFallbackDays
				: limit;
	return longerWindow(planDays, retention.systemDays);
}

/**
 * How far back an organization may read its own audit log — the plan's
 * window in days, or `null` for no limit. `false` = the plan has no audit
 * log (gate the page). Visibility only; storage is `orgAuditRetentionDays`.
 */
export function orgAuditVisibleDays(
	limit: AuditLogDaysLimit,
	retention: AuditRetentionConfig = auditConfig.retention,
): number | null | false {
	if (limit === false) return false;
	if (limit === "unlimited") return retention.unlimitedCapDays;
	return limit;
}
