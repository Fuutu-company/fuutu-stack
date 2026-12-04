/**
 * Prisma-backed AuditSink and the boot-time sink registration.
 *
 * `registerAuditSinks()` runs once per server process at startup
 * (`apps/saas/src/instrumentation.ts`; call it from any other entry point
 * that writes audit events — scripts, workers). It activates the sinks
 * named in `LOG_AUDIT_SINK` (default `db,console`) for every
 * `createAuditLogger(...).record(...)` call across the monorepo.
 */
import {
	type AuditEvent,
	type AuditSink,
	type AuditSinkId,
	auditConfig,
	auditConfigWarnings,
	auditExpiresAt,
	auditHashSecretProblem,
	consoleAuditSink,
	createLogger,
	logsConfig,
	setAuditSinks,
} from "@fuutu/logs";
import {
	type AuditLogInput,
	createAuditLog,
	createAuditLogs,
} from "../queries/audit-log";

function toRow(event: AuditEvent): AuditLogInput {
	return {
		eventId: event.eventId ?? event.action,
		category: event.category ?? null,
		severity: event.severity ?? null,
		scope: event.scope ?? null,
		outcome: event.outcome ?? "success",
		actorType: event.actorType ?? null,
		actorId: event.actorId ?? null,
		userId: event.userId ?? null,
		impersonatorId: event.impersonatorId ?? null,
		organizationId: event.organizationId ?? null,
		targetType: event.targetType ?? null,
		targetId: event.targetId ?? null,
		source: event.source ?? null,
		requestId: event.requestId ?? null,
		ip: event.ip ?? null,
		userAgent: event.userAgent ?? null,
		metadata: event.metadata as AuditLogInput["metadata"],
		...(event.createdAt ? { createdAt: event.createdAt } : {}),
		expiresAt: auditExpiresAt(event),
	};
}

export const prismaAuditSink: AuditSink = {
	async record(event) {
		await createAuditLog(toRow(event));
	},
	/** One INSERT for a whole batch (the writer flushes in bulk). */
	async recordMany(events) {
		await createAuditLogs(events.map(toRow));
	},
};

/**
 * Activates the audit sinks named in `LOG_AUDIT_SINK` (or `ids`) for this
 * process. Idempotent — a second call replaces the first. Returns the ids.
 * Throws in production when audit pseudonyms are configured but
 * `AUDIT_HASH_SECRET` is missing or shorter than 32 characters.
 */
export function registerAuditSinks(
	ids?: readonly AuditSinkId[],
): AuditSinkId[] {
	// Fail fast: production must not create pseudonyms without a dedicated
	// secret (no hard-coded or auth-secret fallback).
	const secretProblem = auditHashSecretProblem(auditConfig);
	if (secretProblem) throw new Error(secretProblem);
	const active = ids ?? logsConfig.auditSinks;
	// Built per call, not at module load — importing @fuutu/db must not
	// touch @fuutu/logs exports (test mocks of the logger stay minimal).
	const sinks: Record<AuditSinkId, AuditSink> = {
		db: prismaAuditSink,
		console: consoleAuditSink,
	};
	setAuditSinks(active.map((id) => sinks[id]));
	// Config choices that weaken the trail are said once, at boot.
	const warnings = auditConfigWarnings();
	if (warnings.length > 0) {
		const log = createLogger({ scope: "audit" });
		for (const warning of warnings) log.warn(warning);
	}
	return [...active];
}
