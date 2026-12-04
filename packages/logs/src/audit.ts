import { SENSITIVE_METADATA_KEY } from "./audit-redact";
import { logsConfig } from "./config";
import type { AuditEvent, AuditSink } from "./types";

// The writer already redacts every event (audit-redact.ts); the console
// sink filters again so a direct `consoleAuditSink.record()` is safe too.
/** Copy of audit metadata with sensitive keys removed — for console output. */
function safeMetadata(
	metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(metadata ?? {}).filter(
			([key]) => !SENSITIVE_METADATA_KEY.test(key),
		),
	);
}

/**
 * Built-in console sink — `LOG_AUDIT_SINK` contains `console` (default:
 * `db,console`). Prints one `info` line per event so tests and the dev
 * shell see audit events without a database.
 *
 * Uses `console.info` (not evlog) so audit events don't re-enter the log
 * stream.
 */
export const consoleAuditSink: AuditSink = {
	async record(event) {
		console.info(`[audit] ${event.action}`, {
			// Metadata first — canonical fields must win on key collisions.
			...safeMetadata(event.metadata),
			userId: event.userId ?? null,
			organizationId: event.organizationId ?? null,
			ip: event.ip ?? null,
			userAgent: event.userAgent ?? null,
		});
	},
};

/**
 * Active sinks live on `globalThis`, not in module scope: Next.js may
 * evaluate this module once per bundle (instrumentation, route handlers,
 * server components), and the sinks registered at boot must be the ones
 * every bundle writes to. `null` = nothing registered yet.
 */
const SINKS_KEY = Symbol.for("fuutu.audit.sinks");
type SinkState = { sinks: AuditSink[] | null; warnedUnregistered: boolean };

function sinkState(): SinkState {
	const scope = globalThis as typeof globalThis & {
		[SINKS_KEY]?: SinkState;
	};
	scope[SINKS_KEY] ??= { sinks: null, warnedUnregistered: false };
	return scope[SINKS_KEY];
}

/**
 * Sinks before `registerAuditSinks()` (`@fuutu/db`) ran: only the built-in
 * console sink can exist here — `@fuutu/logs` never imports the database.
 * A configured `db` sink that was never registered is reported once, so a
 * process that forgot the boot call does not silently lose its trail.
 */
function unregisteredSinks(): AuditSink[] {
	const ids = logsConfig.auditSinks;
	const state = sinkState();
	if (
		ids.includes("db") &&
		!state.warnedUnregistered &&
		process.env.NODE_ENV !== "test"
	) {
		state.warnedUnregistered = true;
		console.warn(
			'[audit] LOG_AUDIT_SINK includes "db" but no db sink is registered in this process — call registerAuditSinks() from @fuutu/db at startup. Audit events go to the console only.',
		);
	}
	return ids.includes("console") ? [consoleAuditSink] : [];
}

/** Replaces every active sink — `registerAuditSinks()` calls this at boot. */
export function setAuditSinks(sinks: readonly AuditSink[]): void {
	sinkState().sinks = [...sinks];
}

/** Replaces every active sink with one sink. */
export function setAuditSink(sink: AuditSink): void {
	setAuditSinks([sink]);
}

/** Forgets registered sinks (tests) — back to the unregistered default. */
export function resetAuditSinks(): void {
	const state = sinkState();
	state.sinks = null;
	state.warnedUnregistered = false;
}

/** The sinks every audit event is written to, in order. */
export function getAuditSinks(): readonly AuditSink[] {
	return sinkState().sinks ?? unregisteredSinks();
}

/** One sink that writes to all active sinks; rejects with the first failure. */
export function getAuditSink(): AuditSink {
	const sinks = getAuditSinks();
	if (sinks.length === 1 && sinks[0]) return sinks[0];
	return {
		async record(event) {
			const failure = (await writeToSinks(sinks, event))[0];
			if (failure) throw failure;
		},
	};
}

/** Writes `event` to every sink in parallel; returns the failures. */
async function writeToSinks(
	sinks: readonly AuditSink[],
	event: AuditEvent,
): Promise<unknown[]> {
	const results = await Promise.allSettled(
		sinks.map((sink) => sink.record(event)),
	);
	return results
		.filter((r): r is PromiseRejectedResult => r.status === "rejected")
		.map((r) => r.reason);
}
