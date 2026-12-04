import { log as evlogLog } from "evlog";
import { logsConfig } from "./config";
import type {
	AuditEvent,
	AuditLogger,
	AuditSink,
	LoggerOptions,
} from "./types";

// Metadata keys dropped from console output — caller metadata is
// documented as PII-free, but defence-in-depth keeps obvious secrets
// out of the log stream. The persisted sink row always keeps the full
// event.
const SENSITIVE_METADATA_KEY =
	/password|secret|token|api[-_]?key|credential|session|cookie|private/i;

/** Copy of audit metadata with sensitive keys removed — for console mirrors. */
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
 * stream. The module only imports evlog's browser-safe `log` object (same
 * as compat.ts) for sink-failure reporting.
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

/**
 * Persistent audit-log writer. Each `.record()` call writes the event to
 * every active sink (`LOG_AUDIT_SINK`, default `db,console`).
 *
 * Sink failures never throw — they surface as `error` logs — so auth
 * flows are not blocked by audit infrastructure outages. `.recordStrict()`
 * reports the same failure, then rejects.
 */
export function createAuditLogger(options: LoggerOptions = {}): AuditLogger {
	const { scope } = options;
	const tag = scope ?? "audit";

	function reportSinkFailure(event: AuditEvent, error: unknown): void {
		const failure = {
			action: event.action,
			error: error instanceof Error ? error.message : String(error),
		};
		// Through evlog so the failure reaches configured drains;
		// console.error stays as fallback for the drains-broken case.
		// Each call is guarded separately — a throwing logger must not
		// break the other fallback or violate the never-throw contract.
		try {
			evlogLog.error({
				tag,
				message: "audit sink failure",
				...failure,
			});
		} catch {
			// evlog itself is broken — fall through to console.
		}
		try {
			console.error(`[${tag}] audit sink failure`, failure);
		} catch {
			// Nothing left to report to.
		}
	}

	async function write(event: AuditEvent): Promise<unknown[]> {
		const failures = await writeToSinks(getAuditSinks(), event);
		for (const failure of failures) reportSinkFailure(event, failure);
		return failures;
	}

	return {
		async record(event: AuditEvent) {
			await write(event);
		},
		async recordStrict(event: AuditEvent) {
			const failures = await write(event);
			if (failures.length > 0) throw failures[0];
		},
	};
}
