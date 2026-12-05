/**
 * Audit-log configuration — owned by @fuutu/logs. Edit the values here;
 * never fork call sites. Sinks stay env-driven (`LOG_AUDIT_SINK`,
 * `logsConfig.auditSinks`).
 *
 * Defaults favour privacy: org admins see no IP or user agent (opt-in
 * below), and IP, user agent and personal details (emails, identifier
 * hashes) are scrubbed from rows after `retention.piiDays` (90). Member
 * sign-ins stay visible to org admins.
 */
import { type AuditCategory, resolveAuditEvent } from "./audit-catalog";

/** A plan limit as `LIMITS[plan].auditLogDays` declares it. */
export type AuditLogDaysLimit = number | false | "unlimited";

export type AuditRetentionConfig = {
	/** Rows without an organization that only system admins read (support actions, failed sign-ins), and the minimum storage for every organization row whatever its plan shows. `null` = keep forever. */
	systemDays: number | null;
	/** A user's own rows without an organization (sign-ups, account security). `null` = keep forever. */
	userDays: number | null;
	/** Organization rows on a plan with `auditLogDays: false` — kept for support/security, not shown to the org. Never below `systemDays`. `null` = keep forever. */
	orgFallbackDays: number | null;
	/** Organization rows on a plan with `auditLogDays: "unlimited"`. `null` = really keep forever. */
	unlimitedCapDays: number | null;
	/** Events marked `retention: "short"` (failed sign-ins, the generic `api.*` rows). */
	shortDays: number;
	/** IP, user agent and personal details (`auditPiiScrubFields`) are cleared after this many days; the row stays. `null` = kept as long as the row. */
	piiDays: number | null;
};

/**
 * How user-identifying fields (actor, impersonator, user targets, personal
 * metadata ids, IP, user agent) are stored for one scope:
 * - `keep`: as they are;
 * - `pseudonymize`: replaced by a keyed hash (`AUDIT_HASH_SECRET`) — rows
 *   of the same person still correlate, the data stays personal data;
 * - `anonymize`: removed for good — no correlation, no way back.
 */
export type AuditIdentityMode = "keep" | "pseudonymize" | "anonymize";

export type AuditConfig = {
	/** Master switch — `false` records nothing at all. */
	enabled: boolean;
	/** Whole categories on or off. */
	categories: Record<AuditCategory, boolean>;
	/**
	 * Single events (`"org.member.role_changed": false`) or prefixes
	 * (`"api.chat.*": false`). An exact id wins over a prefix, a longer
	 * prefix over a shorter one; both win over the category.
	 */
	events: Record<string, boolean>;
	capture: {
		/** `api.<procedure>` for every API mutation without its own event. */
		genericMutations: boolean;
		/** Mutations rejected as unauthorized/forbidden (`outcome: "denied"`). */
		deniedRequests: boolean;
		/** `auth.sign_in.failed`. */
		failedSignIns: boolean;
		/** How a failed sign-in's email is kept: keyed hash (correlates attempts) or not at all. */
		failedSignInIdentifier: "hash" | "none";
	};
	privacy: {
		/** Stored identity per scope: `system` covers rows without an organization, `org` rows with one. */
		identity: { system: AuditIdentityMode; org: AuditIdentityMode };
		/** What org admins see in their organization's log (storage is unchanged). */
		org: {
			showIp: boolean;
			showUserAgent: boolean;
			showMemberSessions: boolean;
		};
	};
	retention: AuditRetentionConfig;
	write: {
		/** `batched` writes off the request path; `sync` writes before `record()` resolves (serverless without `after()`). */
		mode: "batched" | "sync";
		/** Longest wait before a queued event is written. */
		flushMs: number;
		/** Events per bulk insert. */
		batchSize: number;
		/** Queue bound — beyond it new events are dropped and counted (`getAuditStats().dropped`); `critical` and `required` events are written straight through instead. */
		maxQueue: number;
	};
	limits: {
		/** Longer strings (metadata values, user agent, ids) are cut. */
		maxStringLength: number;
		/** Larger metadata (JSON bytes) is replaced by `{ truncated: true }`. */
		maxMetadataBytes: number;
	};
};

export const auditConfig = {
	enabled: true,
	categories: {
		auth: true,
		security: true,
		organizations: true,
		members: true,
		invitations: true,
		billing: true,
		apiKeys: true,
		webhooks: true,
		storage: true,
		admin: true,
		impersonation: true,
		mcp: true,
		api: true,
		audit: true,
		system: true,
		custom: true,
	},
	events: {
		// High-volume, non-administrative procedures stay out of the
		// generic safety net — re-enable one with `true`.
		"api.chat.*": false,
		"api.ai.*": false,
		"api.notifications.*": false,
	},
	capture: {
		genericMutations: true,
		deniedRequests: true,
		failedSignIns: true,
		failedSignInIdentifier: "hash",
	},
	privacy: {
		identity: { system: "keep", org: "keep" },
		// Org admins see no IP or user agent unless the app opts in.
		org: { showIp: false, showUserAgent: false, showMemberSessions: true },
	},
	retention: {
		systemDays: 365,
		userDays: 365,
		orgFallbackDays: 30,
		unlimitedCapDays: 730,
		shortDays: 30,
		piiDays: 90,
	},
	write: { mode: "batched", flushMs: 250, batchSize: 100, maxQueue: 10_000 },
	limits: { maxStringLength: 256, maxMetadataBytes: 4096 },
} satisfies AuditConfig as AuditConfig;

/**
 * Whether `eventId` is recorded: master switch → `events` (exact, then the
 * longest matching `prefix.*`) → its category.
 */
export function isAuditEventEnabled(
	eventId: string,
	config: AuditConfig = auditConfig,
): boolean {
	if (!config.enabled) return false;
	const exact = config.events[eventId];
	if (exact !== undefined) return exact;
	let best: { length: number; value: boolean } | null = null;
	for (const [pattern, value] of Object.entries(config.events)) {
		if (!pattern.endsWith("*")) continue;
		const prefix = pattern.slice(0, -1);
		if (eventId.startsWith(prefix) && (!best || prefix.length > best.length)) {
			best = { length: prefix.length, value };
		}
	}
	if (best) return best.value;
	return config.categories[resolveAuditEvent(eventId).category] ?? true;
}

/**
 * Config choices worth a boot warning: audit logging off, or a required
 * event (support actions, impersonation) switched off.
 */
export function auditConfigWarnings(
	config: AuditConfig = auditConfig,
	required: readonly string[] = [
		"admin.user.ban",
		"admin.user.impersonate_start",
	],
): string[] {
	if (!config.enabled) {
		return ["auditConfig.enabled is false — no audit events are recorded."];
	}
	return required
		.filter((id) => !isAuditEventEnabled(id, config))
		.map(
			(id) =>
				`auditConfig disables the required audit event "${id}" (${resolveAuditEvent(id).category}) — support actions and impersonation are no longer traceable.`,
		);
}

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

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a row may be deleted, if that is known at write time: short-lived
 * events after `retention.shortDays`, system rows after `systemDays`,
 * user rows after `userDays`. Organization rows return `null` — their
 * plan decides, so the cleanup job resolves them. `null` also for "keep
 * forever".
 */
export function auditExpiresAt(
	event: {
		scope?: string | null;
		eventId?: string;
		action: string;
		createdAt?: Date;
	},
	config: AuditConfig = auditConfig,
): Date | null {
	const id = event.eventId ?? event.action;
	const from = (event.createdAt ?? new Date()).getTime();
	const { retention } = config;
	const days =
		resolveAuditEvent(id).retention === "short"
			? retention.shortDays
			: event.scope === "system"
				? retention.systemDays
				: event.scope === "user"
					? retention.userDays
					: null;
	return days === null ? null : new Date(from + days * DAY_MS);
}
