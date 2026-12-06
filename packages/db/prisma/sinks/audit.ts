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
	auditConfigWarnings,
	auditExpiresAt,
	auditHashSecretProblem,
	consoleAuditSink,
	createLogger,
	getActiveAuditConfig,
	logsConfig,
	setAuditSinks,
	usesAuditPseudonyms,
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
 * Without a valid `AUDIT_HASH_SECRET` in production it warns once and
 * failed sign-ins are kept without an identifier; it throws only when a
 * `pseudonymize` identity mode is configured (no safe fallback).
 */
export function registerAuditSinks(
	ids?: readonly AuditSinkId[],
): AuditSinkId[] {
	// Production never hashes without a dedicated secret (no hard-coded or
	// auth-secret fallback). Failed sign-in identifiers fall back to "none";
	// configured pseudonyms cannot, so the boot stops.
	const config = getActiveAuditConfig();
	const secretProblem = auditHashSecretProblem(config);
	if (secretProblem) {
		if (usesAuditPseudonyms(config)) throw new Error(secretProblem);
		createLogger({ scope: "audit" }).warn(
			`${secretProblem} Until it is set, failed sign-ins are recorded without an identifier (failedSignInIdentifier falls back to "none").`,
		);
	}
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
