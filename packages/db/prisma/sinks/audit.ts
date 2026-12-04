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
	type AuditSink,
	type AuditSinkId,
	consoleAuditSink,
	logsConfig,
	setAuditSinks,
} from "@fuutu/logs";
import { createAuditLog } from "../queries/audit-log";

export const prismaAuditSink: AuditSink = {
	async record(event) {
		await createAuditLog({
			userId: event.userId ?? null,
			organizationId: event.organizationId ?? null,
			action: event.action,
			ip: event.ip ?? null,
			userAgent: event.userAgent ?? null,
			metadata: event.metadata as Parameters<
				typeof createAuditLog
			>[0]["metadata"],
		});
	},
};

/**
 * Activates the audit sinks named in `LOG_AUDIT_SINK` (or `ids`) for this
 * process. Idempotent — a second call replaces the first. Returns the ids.
 */
export function registerAuditSinks(
	ids?: readonly AuditSinkId[],
): AuditSinkId[] {
	const active = ids ?? logsConfig.auditSinks;
	// Built per call, not at module load — importing @fuutu/db must not
	// touch @fuutu/logs exports (test mocks of the logger stay minimal).
	const sinks: Record<AuditSinkId, AuditSink> = {
		db: prismaAuditSink,
		console: consoleAuditSink,
	};
	setAuditSinks(active.map((id) => sinks[id]));
	return [...active];
}
