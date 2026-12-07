/**
 * Audit-log configuration: edit the values here, never call sites.
 * Docs: observability/logging/audit-config
 */
import { type AuditCategory, resolveAuditEvent } from "./audit-catalog";

/** A plan limit as `LIMITS[plan].auditLogDays` declares it. */
export type AuditLogDaysLimit = number | false | "unlimited";

export type AuditRetentionConfig = {
	/** System-only rows, and the minimum storage for every org row whatever its plan. `null` = forever. */
	systemDays: number | null;
	/** A user's own rows without an organization. `null` = forever. */
	userDays: number | null;
	/** Org rows on a plan with `auditLogDays: false` (not shown to the org). Never below `systemDays`. */
	orgFallbackDays: number | null;
	/** Org rows on a plan with `auditLogDays: "unlimited"`. `null` = forever. */
	unlimitedCapDays: number | null;
	/** Events marked `retention: "short"`. */
	shortDays: number;
	/** Days until IP, user agent and personal details are cleared; the row stays. */
	piiDays: number | null;
};

/** How identifying fields are stored: as-is, keyed hash (`AUDIT_HASH_SECRET`), or removed. */
export type AuditIdentityMode = "keep" | "pseudonymize" | "anonymize";

export type AuditConfig = {
	enabled: boolean;
	categories: Record<AuditCategory, boolean>;
	/** Events or `prefix.*`; exact beats longest prefix beats category. */
	events: Record<string, boolean>;
	capture: {
		/** `api.<procedure>` for API mutations without their own event. */
		genericMutations: boolean;
		/** Mutations rejected as unauthorized/forbidden (`outcome: "denied"`). */
		deniedRequests: boolean;
		failedSignIns: boolean;
		/** Failed sign-in email as a keyed hash (correlates attempts) or not at all. */
		failedSignInIdentifier: "hash" | "none";
	};
	privacy: {
		/** `system`: rows without an organization; `org`: rows with one. */
		identity: { system: AuditIdentityMode; org: AuditIdentityMode };
		/** What org admins see; storage is unchanged. */
		org: {
			showIp: boolean;
			showUserAgent: boolean;
			showMemberSessions: boolean;
		};
	};
	retention: AuditRetentionConfig;
	write: {
		/** `sync` for serverless without `after()`. */
		mode: "batched" | "sync";
		flushMs: number;
		batchSize: number;
		/** Beyond it new events are dropped, except `critical` and `required` ones. */
		maxQueue: number;
	};
	limits: {
		maxStringLength: number;
		/** Larger metadata is stored as `{ truncated: true }`. */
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
		// High-volume procedures stay out of the generic net; `true` re-enables.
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

/** Master switch → `events` (exact, longest prefix) → category. */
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

/** Boot warnings: audit off, or a required event switched off. */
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

/** `null` (forever) always wins. */
function longerWindow(a: number | null, b: number | null): number | null {
	if (a === null || b === null) return null;
	return Math.max(a, b);
}

/**
 * Storage days for org rows (`null` = forever). Never below `systemDays`, so a
 * downgrade or cancellation cannot delete history; the plan limits visibility only.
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

/** Days an org may read back (`null` = no limit, `false` = no audit log). */
export function orgAuditVisibleDays(
	limit: AuditLogDaysLimit,
	retention: AuditRetentionConfig = auditConfig.retention,
): number | null | false {
	if (limit === false) return false;
	if (limit === "unlimited") return retention.unlimitedCapDays;
	return limit;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Expiry known at write time; `null` for org rows (their plan decides) and "forever". */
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
