import { isSensitiveAuditKey } from "./audit-redact";
import { logsConfig } from "./config";
import type { AuditEvent, AuditSink } from "./types";

// Filters again so a direct `consoleAuditSink.record()` is safe too.
function safeMetadata(
	metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(metadata ?? {}).filter(([key]) => !isSensitiveAuditKey(key)),
	);
}

/** Uses `console.info`, not evlog, so audit events don't re-enter the log stream. */
export const consoleAuditSink: AuditSink = {
	async record(event) {
		console.info(`[audit] ${event.action}`, {
			// Metadata first: canonical fields win on key collisions.
			...safeMetadata(event.metadata),
			userId: event.userId ?? null,
			organizationId: event.organizationId ?? null,
			ip: event.ip ?? null,
			userAgent: event.userAgent ?? null,
		});
	},
};

/** On `globalThis`: Next.js may evaluate this module once per bundle. */
const SINKS_KEY = Symbol.for("fuutu.audit.sinks");
type SinkState = { sinks: AuditSink[] | null; warnedUnregistered: boolean };

function sinkState(): SinkState {
	const scope = globalThis as typeof globalThis & {
		[SINKS_KEY]?: SinkState;
	};
	scope[SINKS_KEY] ??= { sinks: null, warnedUnregistered: false };
	return scope[SINKS_KEY];
}

/** Before `registerAuditSinks()`: console only; a missing `db` registration is reported once. */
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

export function setAuditSinks(sinks: readonly AuditSink[]): void {
	sinkState().sinks = [...sinks];
}

export function setAuditSink(sink: AuditSink): void {
	setAuditSinks([sink]);
}

/** Tests only. */
export function resetAuditSinks(): void {
	const state = sinkState();
	state.sinks = null;
	state.warnedUnregistered = false;
}

export function getAuditSinks(): readonly AuditSink[] {
	return sinkState().sinks ?? unregisteredSinks();
}

/** Rejects with the first failure. */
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
