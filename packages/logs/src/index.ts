/**
 * Logging facade over evlog; Node-only APIs live in subpath exports.
 * Docs: observability/logging
 */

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
export { createLogger } from "./compat";
export type { AuditSinkId, DrainId } from "./config";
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
