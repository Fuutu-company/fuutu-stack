/**
 * The audit writer: catalog lookup → enabled check → redaction →
 * anonymization → sinks. `record()` only enqueues — the request never
 * waits for the database (`auditConfig.write.mode: "batched"`); the queue
 * is flushed in bulk every `flushMs` or `batchSize` events, bounded by
 * `maxQueue` (beyond it events are dropped and counted). `recordStrict()`
 * writes before it resolves and rejects when a sink fails.
 */
import { log as evlogLog } from "evlog";
import { getAuditSinks } from "./audit";
import {
	type AuditEventIdInput,
	auditTargetOf,
	canonicalAuditEventId,
	resolveAuditEvent,
} from "./audit-catalog";
import {
	type AuditConfig,
	auditConfig,
	isAuditEventEnabled,
} from "./audit-config";
import {
	type AuditChange,
	applyIdentityMode,
	personalFieldsOf,
	redactMetadata,
} from "./audit-redact";
import type {
	AuditActorType,
	AuditEvent,
	AuditLogger,
	AuditOutcome,
	AuditSink,
	AuditSource,
	LoggerOptions,
} from "./types";

/** What a call site passes — everything but the id is optional. */
export type AuditRecordInput = {
	/** The acting user. */
	userId?: string | null;
	organizationId?: string | null;
	targetType?: string | null;
	targetId?: string | null;
	/**
	 * What the log shows for the target: the API key's name, the invitee's
	 * email, the webhook's host. Not stored for `user` targets — the log
	 * reads the user's name at display time.
	 */
	targetLabel?: string | null;
	/** What happened — only the fields the catalog event's `details` allows. */
	details?: Record<string, unknown>;
	/** Before/after of changed fields the catalog event's `changes` allows. */
	changes?: Record<string, AuditChange>;
	/** @deprecated Use `details` — merged into it (`details` wins). */
	metadata?: Record<string, unknown>;
	outcome?: AuditOutcome;
	actorType?: AuditActorType;
	/** The actor when it is not a user (API key id, …). */
	actorId?: string | null;
	impersonatorId?: string | null;
	ip?: string | null;
	userAgent?: string | null;
	source?: AuditSource;
	requestId?: string | null;
};

/**
 * Request context (actor, IP, user agent, request id) a server runtime
 * provides for every event recorded inside a request — set by
 * `@fuutu/logs/server`; explicit input fields always win.
 */
export type AuditContextProvider = () => Partial<AuditRecordInput> | undefined;

/**
 * Told synchronously, inside the caller's async context, about every
 * `record()` / `recordStrict()` call — recorded or disabled by config.
 * `@fuutu/logs/server` uses it to know whether a request wrote its own
 * event (`trackAuditEvents`).
 */
export type AuditRecordObserver = (eventId: string) => void;

export type AuditStats = {
	/** Events waiting in the queue. */
	queued: number;
	/** Events every sink accepted. */
	written: number;
	/** Events dropped because the queue was full. */
	dropped: number;
	/** Events a sink rejected. */
	failed: number;
	/** Events not recorded because auditConfig disables them. */
	disabled: number;
};

type WriterState = {
	queue: AuditEvent[];
	pending: Set<Promise<unknown>>;
	timer: ReturnType<typeof setTimeout> | null;
	flushing: Promise<void> | null;
	stats: Omit<AuditStats, "queued">;
	contextProvider: AuditContextProvider | null;
	recordObserver: AuditRecordObserver | null;
	exitHook: boolean;
	warned: Set<string>;
	lastDropReport: number;
};

const STATE_KEY = Symbol.for("fuutu.audit.writer");

/** On `globalThis` — one queue per process, shared by every Next.js bundle. */
function state(): WriterState {
	const scope = globalThis as typeof globalThis & { [STATE_KEY]?: WriterState };
	scope[STATE_KEY] ??= {
		queue: [],
		pending: new Set(),
		timer: null,
		flushing: null,
		stats: { written: 0, dropped: 0, failed: 0, disabled: 0 },
		contextProvider: null,
		recordObserver: null,
		exitHook: false,
		warned: new Set(),
		lastDropReport: 0,
	};
	return scope[STATE_KEY];
}

let configOverride: AuditConfig | null = null;
const config = () => configOverride ?? auditConfig;

/** The config the writer uses — `auditConfig`, or a test override. */
export function getActiveAuditConfig(): AuditConfig {
	return config();
}

/** Tests only: run the writer with another config (`null` restores `auditConfig`). */
export function setAuditConfigForTesting(next: AuditConfig | null): void {
	configOverride = next;
}

/** Registers the record observer (`@fuutu/logs/server`). */
export function setAuditRecordObserver(
	observer: AuditRecordObserver | null,
): void {
	state().recordObserver = observer;
}

/** Registers the request-context provider (`@fuutu/logs/server`). */
export function setAuditContextProvider(
	provider: AuditContextProvider | null,
): void {
	state().contextProvider = provider;
}

function report(tag: string, message: string, data: Record<string, unknown>) {
	// Through evlog so failures reach configured drains; console.error stays
	// as fallback. Each call is guarded — reporting must never throw.
	try {
		evlogLog.error({ tag, message, ...data });
	} catch {
		// evlog itself is broken — fall through to console.
	}
	try {
		console.error(`[${tag}] ${message}`, data);
	} catch {
		// Nothing left to report to.
	}
}

function warnOnce(key: string, message: string) {
	const { warned } = state();
	if (warned.has(key) || process.env.NODE_ENV === "production") return;
	warned.add(key);
	try {
		console.warn(message);
	} catch {
		// ignore
	}
}

/** Builds the stored event, or `null` when the config disables it. */
async function prepare(
	requestedId: string,
	input: AuditRecordInput,
	createdAt: Date,
): Promise<AuditEvent | null> {
	const cfg = config();
	const eventId = canonicalAuditEventId(requestedId);
	// Synchronous, before any await: still in the caller's async context.
	try {
		state().recordObserver?.(eventId);
	} catch {
		// An observer must never break recording.
	}
	if (!isAuditEventEnabled(eventId, cfg)) {
		state().stats.disabled += 1;
		return null;
	}
	const definition = resolveAuditEvent(eventId);
	const context = state().contextProvider?.() ?? {};
	const merged: AuditRecordInput = { ...context };
	for (const [key, value] of Object.entries(input)) {
		if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
	}
	const organizationId = merged.organizationId ?? null;
	const scope =
		definition.scope === "auto"
			? organizationId
				? "org"
				: "user"
			: definition.scope;
	const target = auditTargetOf(definition);
	const targetType =
		merged.targetType ?? (merged.targetId ? (target?.type ?? null) : null);
	const { metadata, dropped } = redactMetadata(
		{
			details:
				merged.metadata || merged.details
					? { ...merged.metadata, ...merged.details }
					: undefined,
			changes: merged.changes,
			// User targets are labelled from the user table when read — no
			// names or emails of accounts are copied into the log.
			targetLabel: targetType === "user" ? null : merged.targetLabel,
		},
		definition,
		cfg.limits,
	);
	for (const key of dropped) {
		warnOnce(
			`${eventId}:${key}`,
			`[audit] "${eventId}" dropped detail "${key}" — declare it in the event's \`details\` (or \`changes\`) with its type to keep it.`,
		);
	}
	if (
		merged.targetId &&
		targetType &&
		targetType !== "user" &&
		!merged.targetLabel
	) {
		warnOnce(
			`${eventId}:targetLabel`,
			`[audit] "${eventId}" has a ${targetType} target without \`targetLabel\` — the log can only show its id.`,
		);
	}
	const max = cfg.limits.maxStringLength;
	const cap = (value: string | null | undefined): string | null =>
		value == null
			? null
			: value.length > max
				? `${value.slice(0, max)}…`
				: value;
	const userId = merged.userId ?? null;
	const event: AuditEvent = {
		action: eventId,
		eventId,
		category: definition.category,
		severity: definition.severity,
		scope,
		outcome: merged.outcome ?? "success",
		actorType: merged.actorType ?? (userId ? "user" : "system"),
		actorId: cap(merged.actorId ?? userId),
		userId,
		impersonatorId: merged.impersonatorId ?? null,
		organizationId,
		targetType: cap(targetType),
		targetId: cap(merged.targetId),
		ip: cap(merged.ip),
		userAgent: cap(merged.userAgent),
		metadata,
		source: merged.source ?? "app",
		requestId: cap(merged.requestId),
		createdAt,
	};
	const mode =
		scope === "org" ? cfg.privacy.identity.org : cfg.privacy.identity.system;
	return applyIdentityMode(event, mode, personalFieldsOf(definition));
}

/** Events that must never be dropped: `critical` severity or `required`. */
function isPriority(eventId: string): boolean {
	const definition = resolveAuditEvent(eventId);
	return definition.severity === "critical" || definition.required === true;
}

async function writeBatch(
	sinks: readonly AuditSink[],
	events: readonly AuditEvent[],
	tag: string,
): Promise<unknown[]> {
	const results = await Promise.allSettled(
		sinks.map((sink) =>
			sink.recordMany
				? sink.recordMany(events)
				: Promise.all(events.map((event) => sink.record(event))),
		),
	);
	const failures: unknown[] = [];
	for (const result of results) {
		if (result.status === "rejected") {
			failures.push(result.reason);
			report(tag, "audit sink failure", {
				action: events.length === 1 ? events[0]?.action : undefined,
				events: events.length,
				error:
					result.reason instanceof Error
						? result.reason.message
						: String(result.reason),
			});
		}
	}
	const stats = state().stats;
	if (failures.length > 0) stats.failed += events.length;
	else stats.written += events.length;
	return failures;
}

function installExitHook() {
	const s = state();
	if (s.exitHook) return;
	s.exitHook = true;
	if (typeof process !== "undefined" && typeof process.once === "function") {
		// `beforeExit` fires when the event loop drains — flush what is left.
		process.once("beforeExit", () => {
			void flushAuditLogs();
		});
	}
}

function schedule(delay: number) {
	const s = state();
	if (s.timer) {
		if (delay > 0) return;
		clearTimeout(s.timer);
	}
	s.timer = setTimeout(() => {
		state().timer = null;
		void flushQueue();
	}, delay);
	// Never keep a process alive just for the audit timer.
	(s.timer as { unref?: () => void }).unref?.();
}

function enqueue(event: AuditEvent) {
	const s = state();
	const cfg = config();
	if (s.queue.length >= cfg.write.maxQueue) {
		if (isPriority(event.eventId ?? event.action)) {
			// Full queue: write a critical/required event straight through
			// instead of dropping it — a flood must never hide it.
			track(writeBatch(getAuditSinks(), [event], "audit"));
			return;
		}
		s.stats.dropped += 1;
		const now = Date.now();
		if (now - s.lastDropReport > 10_000) {
			s.lastDropReport = now;
			report("audit", "audit queue full — events dropped", {
				dropped: s.stats.dropped,
				maxQueue: cfg.write.maxQueue,
			});
		}
		return;
	}
	s.queue.push(event);
	installExitHook();
	schedule(s.queue.length >= cfg.write.batchSize ? 0 : cfg.write.flushMs);
}

async function flushQueue(): Promise<void> {
	const s = state();
	if (s.flushing) return s.flushing;
	if (s.queue.length === 0) return;
	s.flushing = (async () => {
		// Yield first: `s.flushing` must be assigned before `finally` clears it.
		await Promise.resolve();
		try {
			while (s.queue.length > 0) {
				const batch = s.queue.splice(0, config().write.batchSize);
				await writeBatch(getAuditSinks(), batch, "audit");
			}
		} finally {
			s.flushing = null;
		}
	})();
	return s.flushing;
}

/** Writes everything queued (and still being prepared) now. */
export async function flushAuditLogs(): Promise<void> {
	const s = state();
	while (s.pending.size > 0 || s.queue.length > 0 || s.flushing) {
		await Promise.allSettled([...s.pending]);
		if (s.timer) {
			clearTimeout(s.timer);
			s.timer = null;
		}
		await flushQueue();
	}
}

/** Writer counters — `dropped > 0` means the queue bound was hit. */
export function getAuditStats(): AuditStats {
	const s = state();
	return { queued: s.queue.length, ...s.stats };
}

/** Tests only: empty the queue and zero the counters. */
export function resetAuditWriterForTesting(): void {
	const s = state();
	if (s.timer) clearTimeout(s.timer);
	s.timer = null;
	s.queue = [];
	s.pending.clear();
	s.stats = { written: 0, dropped: 0, failed: 0, disabled: 0 };
	s.warned.clear();
	s.contextProvider = null;
}

function track(promise: Promise<unknown>) {
	const { pending } = state();
	pending.add(promise);
	void promise.finally(() => pending.delete(promise));
}

async function recordEvent(
	eventId: string,
	input: AuditRecordInput,
	tag: string,
): Promise<void> {
	const createdAt = new Date();
	const work = (async () => {
		try {
			const event = await prepare(eventId, input, createdAt);
			if (!event) return;
			if (config().write.mode === "sync") {
				await writeBatch(getAuditSinks(), [event], tag);
			} else {
				enqueue(event);
			}
		} catch (error) {
			report(tag, "audit event could not be prepared", {
				action: eventId,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	})();
	track(work);
	if (config().write.mode === "sync") await work;
}

async function recordEventStrict(
	eventId: string,
	input: AuditRecordInput,
	tag: string,
): Promise<void> {
	const event = await prepare(eventId, input, new Date());
	if (!event) return;
	const failures = await writeBatch(getAuditSinks(), [event], tag);
	if (failures.length > 0) throw failures[0];
}

/**
 * Typed audit API.
 *
 * ```ts
 * audit.record("org.member.role_changed", {
 *   organizationId,
 *   targetId: memberUserId,
 *   changes: { role: { from: "member", to: "admin" } },
 * });
 * audit.record("api_key.created", {
 *   targetId: key.id,
 *   targetLabel: key.name,
 *   details: { name: key.name, prefix: key.prefix },
 * });
 * ```
 */
export const audit = {
	/** Queued; resolves at once (batched mode) and never throws. */
	record(eventId: AuditEventIdInput, input: AuditRecordInput = {}) {
		return recordEvent(eventId, input, "audit");
	},
	/** Written before it resolves; rejects when a sink fails. Disabled events resolve without a row. */
	recordStrict(eventId: AuditEventIdInput, input: AuditRecordInput = {}) {
		return recordEventStrict(eventId, input, "audit");
	},
	isEnabled(eventId: AuditEventIdInput): boolean {
		return isAuditEventEnabled(canonicalAuditEventId(eventId), config());
	},
	flush: flushAuditLogs,
};

function toInput(event: AuditEvent): AuditRecordInput {
	const { action: _action, eventId: _eventId, createdAt: _at, ...rest } = event;
	return {
		userId: rest.userId,
		organizationId: rest.organizationId,
		ip: rest.ip,
		userAgent: rest.userAgent,
		metadata: rest.metadata,
		outcome: rest.outcome,
		actorType: rest.actorType,
		actorId: rest.actorId,
		impersonatorId: rest.impersonatorId,
		targetType: rest.targetType,
		targetId: rest.targetId,
		source: rest.source,
		requestId: rest.requestId,
	};
}

/**
 * @deprecated Use `audit.record(eventId, input)`. Kept so existing
 * `createAuditLogger().record({ action, … })` calls keep working: legacy
 * ids are rewritten to their catalog id, unknown ids are recorded under
 * the `custom` category. Same queue, config and redaction as `audit`.
 */
export function createAuditLogger(options: LoggerOptions = {}): AuditLogger {
	const tag = options.scope ?? "audit";
	return {
		record(event: AuditEvent) {
			return recordEvent(event.eventId ?? event.action, toInput(event), tag);
		},
		recordStrict(event: AuditEvent) {
			return recordEventStrict(
				event.eventId ?? event.action,
				toInput(event),
				tag,
			);
		},
	};
}
