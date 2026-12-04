export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogMeta = Record<string, unknown>;

export interface Logger {
	debug(message: string, meta?: LogMeta): void;
	info(message: string, meta?: LogMeta): void;
	warn(message: string, meta?: LogMeta): void;
	error(message: string, meta?: LogMeta): void;
}

export interface LoggerOptions {
	scope?: string;
}

// ──────────────────────────────────────────────────────────────────────────
// Audit logs — persistent, append-only, forensic. Lives alongside the
// ephemeral evlog log stream so every `audit.record(…)` call:
//   1. writes the canonical row via the active AuditSink (source of truth)
//   2. mirrors an `info` line through console for devs (browser-safe — see audit.ts)
// ──────────────────────────────────────────────────────────────────────────

/** Who may read an audit row: system admins only, the organization's admins too, or the user themselves too. */
export type AuditScope = "system" | "org" | "user";
export type AuditSeverity = "info" | "notice" | "warning" | "critical";
export type AuditOutcome = "success" | "failure" | "denied";
export type AuditActorType =
	| "user"
	| "api_key"
	| "mcp_token"
	| "system"
	| "provider"
	| "anonymous";
export type AuditSource = "api" | "auth" | "mcp" | "webhook" | "cron" | "app";

export interface AuditEvent {
	/** Dotted action identifier — same value as `eventId` (kept for existing sinks). */
	action: string;
	/** Catalog id, e.g. "org.member.removed". Set by the writer. */
	eventId?: string;
	/** The acting user. Nullable for anonymous and system flows. */
	userId?: string | null;
	/** Organization scope of the event. NULL for user-scoped/auth events. */
	organizationId?: string | null;
	/** Request IP address if available. */
	ip?: string | null;
	/** Request User-Agent if available. */
	userAgent?: string | null;
	/** Arbitrary structured payload. Must be JSON-serialisable. */
	metadata?: Record<string, unknown>;
	/** Catalog category (`auditConfig.categories`). Set by the writer. */
	category?: string;
	severity?: AuditSeverity;
	scope?: AuditScope;
	outcome?: AuditOutcome;
	actorType?: AuditActorType;
	/** Pseudonymous actor id when `anonymize.<scope>.actor` is on; else the actor's id (user or API key). */
	actorId?: string | null;
	/** Support admin acting through an impersonation session. */
	impersonatorId?: string | null;
	targetType?: string | null;
	targetId?: string | null;
	source?: AuditSource;
	requestId?: string | null;
	/** Event time — set by the writer, so batched rows keep their real order. */
	createdAt?: Date;
}

export interface AuditSink {
	record(event: AuditEvent): Promise<void>;
	/** Optional bulk write — the batched writer uses it when present. */
	recordMany?(events: readonly AuditEvent[]): Promise<void>;
}

export interface AuditLogger {
	/** Queued (`auditConfig.write`) — never throws; a sink failure is logged. */
	record(event: AuditEvent): Promise<void>;
	/**
	 * Written before it resolves, rejects when a sink fails — for actions
	 * that must not run without a persisted row (impersonation, irreversible
	 * deletes).
	 */
	recordStrict(event: AuditEvent): Promise<void>;
}
