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

/** Readers: system admins, plus the org's admins (`org`) or the user (`user`). */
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
	/** Same value as `eventId`, kept for existing sinks. */
	action: string;
	eventId?: string;
	userId?: string | null;
	organizationId?: string | null;
	ip?: string | null;
	userAgent?: string | null;
	/** Must be JSON-serialisable. */
	metadata?: Record<string, unknown>;
	category?: string;
	severity?: AuditSeverity;
	scope?: AuditScope;
	outcome?: AuditOutcome;
	actorType?: AuditActorType;
	/** A pseudonym or `null` under a `privacy.identity` mode. */
	actorId?: string | null;
	impersonatorId?: string | null;
	targetType?: string | null;
	targetId?: string | null;
	source?: AuditSource;
	requestId?: string | null;
	/** Set by the writer so batched rows keep their real order. */
	createdAt?: Date;
}

export interface AuditSink {
	record(event: AuditEvent): Promise<void>;
	recordMany?(events: readonly AuditEvent[]): Promise<void>;
}

export interface AuditLogger {
	/** Never throws; a sink failure is logged. */
	record(event: AuditEvent): Promise<void>;
	/** Rejects when a sink fails: for actions that must not run without a row. */
	recordStrict(event: AuditEvent): Promise<void>;
}
