/**
 * @fuutu/logs — evlog-backed logging facade.
 *
 * This package is the single import source for logging across the monorepo.
 * It wraps evlog (https://evlog.dev) and exposes:
 *
 * - `createLogger({ scope })` — backward-compat scoped logger (debug/info/warn/error)
 * - `createAuditLogger({ scope })` — persistent audit trail writer
 *
 * Server-only APIs (initLogs, drains, framework integrations) are available
 * via subpath exports to keep Node-only modules out of browser bundles:
 *   import { initLogs } from "@fuutu/logs/server"
 *   import { createError } from "@fuutu/logs/errors"
 *   import { evlog, withEvlog } from "@fuutu/logs/orpc"
 *   import { createEvlog } from "@fuutu/logs/next"
 *
 * Drains are env-driven via LOG_DRAIN (comma-separated):
 *   LOG_DRAIN=""           → console only (default, always on)
 *   LOG_DRAIN="sentry"     → + Sentry Logs (needs SENTRY_DSN)
 *   LOG_DRAIN="axiom"      → + Axiom (needs AXIOM_TOKEN + AXIOM_DATASET)
 *   LOG_DRAIN="fs"         → + NDJSON files in .evlog/logs/
 *   LOG_DRAIN="memory"     → + in-memory ring buffer (dev/agents)
 *   LOG_DRAIN="sentry,fs"  → both
 *
 * To swap evlog for another library: replace drains.ts + compat.ts.
 * The rest of the monorepo imports only from @fuutu/logs and is unaffected.
 */

// Audit (separate from ephemeral log stream)
export {
	consoleAuditSink,
	getAuditSink,
	getAuditSinks,
	resetAuditSinks,
	setAuditSink,
	setAuditSinks,
} from "./audit";
export type {
	AuditCategory,
	AuditDetailField,
	AuditDetailsSchema,
	AuditDetailType,
	AuditEventDefinition,
	AuditEventId,
	AuditEventIdInput,
	AuditTargetDefinition,
} from "./audit-catalog";
export {
	AUDIT_CATEGORIES,
	AUDIT_RESERVED_DETAIL_KEYS,
	allAuditEvents,
	auditDetailField,
	auditEventIdVariants,
	auditPiiScrubFields,
	auditTargetOf,
	canonicalAuditEventId,
	defineAuditEvent,
	isKnownAuditEvent,
	KIT_AUDIT_EVENTS,
	resolveAuditEvent,
} from "./audit-catalog";
export type {
	AuditConfig,
	AuditIdentityMode,
	AuditLogDaysLimit,
	AuditRetentionConfig,
} from "./audit-config";
export {
	auditConfig,
	auditConfigWarnings,
	auditExpiresAt,
	isAuditEventEnabled,
	orgAuditRetentionDays,
	orgAuditVisibleDays,
} from "./audit-config";
export type {
	AuditChange,
	AuditErasureSubject,
	AuditPayload,
} from "./audit-redact";
export {
	applyIdentityMode,
	auditHashSecretProblem,
	canHashAuditIdentifiers,
	hashAuditIdentifier,
	isSensitiveAuditKey,
	personalFieldsOf,
	redactMetadata,
	scrubAuditMetadata,
	usesAuditPseudonyms,
} from "./audit-redact";
export {
	auditSentenceValues,
	icuMessageParams,
	missingSentenceParams,
} from "./audit-sentence";
export type {
	AuditContextProvider,
	AuditRecordInput,
	AuditStats,
} from "./audit-writer";
export {
	audit,
	createAuditLogger,
	flushAuditLogs,
	getActiveAuditConfig,
	getAuditStats,
	resetAuditWriterForTesting,
	setAuditConfigForTesting,
	setAuditContextProvider,
} from "./audit-writer";
// Backward-compat facade — imports only evlog's `log` object (browser-safe)
export { createLogger } from "./compat";
export type { AuditSinkId, DrainId } from "./config";
// Config
export { DEFAULT_AUDIT_SINKS, logsConfig } from "./config";
export type {
	AuditActorType,
	AuditEvent,
	AuditLogger,
	AuditOutcome,
	AuditScope,
	AuditSeverity,
	AuditSink,
	AuditSource,
	Logger,
	LoggerOptions,
	LogLevel,
	LogMeta,
} from "./types";
