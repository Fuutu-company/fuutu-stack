/**
 * Request context for audit events — server-only (`node:async_hooks`),
 * exported from `@fuutu/logs/server`. Inside `runWithAuditContext()` every
 * `audit.record()` picks up the request's IP, user agent, source, request
 * id and — once the API has authenticated the caller — the actor, so call
 * sites deep in a request (Better Auth hooks, domain code) pass only what
 * the event is about. Explicit input fields always win.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import {
	type AuditRecordInput,
	setAuditContextProvider,
	setAuditRecordObserver,
} from "./audit-writer";

/** What a request contributes to each event recorded inside it. */
export type AuditRequestContext = Pick<
	AuditRecordInput,
	| "userId"
	| "actorType"
	| "actorId"
	| "impersonatorId"
	| "ip"
	| "userAgent"
	| "source"
	| "requestId"
>;

const STORE_KEY = Symbol.for("fuutu.audit.context");

/** One store per process, shared by every Next.js bundle (like the writer queue). */
function storage(): AsyncLocalStorage<AuditRequestContext> {
	const scope = globalThis as typeof globalThis & {
		[STORE_KEY]?: AsyncLocalStorage<AuditRequestContext>;
	};
	scope[STORE_KEY] ??= new AsyncLocalStorage<AuditRequestContext>();
	return scope[STORE_KEY];
}

const provide = () => storage().getStore();

/** Runs `fn` with `context` as the audit context of everything it calls. */
export function runWithAuditContext<T>(
	context: AuditRequestContext,
	fn: () => T,
): T {
	// Re-registered on every request: cheap, and survives a writer reset.
	setAuditContextProvider(provide);
	return storage().run({ ...context }, fn);
}

/**
 * Adds to the current request's audit context (e.g. the actor once the
 * caller is authenticated). Outside `runWithAuditContext` it does nothing.
 */
export function setAuditContext(patch: AuditRequestContext): void {
	const store = storage().getStore();
	if (store) Object.assign(store, patch);
}

/** The current request's audit context, if any. */
export function getAuditContext(): AuditRequestContext | undefined {
	return storage().getStore();
}

/** Events recorded inside one `trackAuditEvents` scope (and its nested ones). */
export type AuditEventTracker = {
	/** Calls to `audit.record()` / `recordStrict()`, including ones the config disables. */
	recorded: number;
	readonly parent: AuditEventTracker | undefined;
};

const TRACKER_KEY = Symbol.for("fuutu.audit.tracker");

function trackers(): AsyncLocalStorage<AuditEventTracker> {
	const scope = globalThis as typeof globalThis & {
		[TRACKER_KEY]?: AsyncLocalStorage<AuditEventTracker>;
	};
	scope[TRACKER_KEY] ??= new AsyncLocalStorage<AuditEventTracker>();
	return scope[TRACKER_KEY];
}

function observe() {
	// Counts up the chain: a nested scope's event also belongs to its parent.
	for (let t = trackers().getStore(); t; t = t.parent) t.recorded += 1;
}

/**
 * Runs `fn` with a fresh tracker and hands it over, so the caller can see
 * afterwards whether anything inside recorded an audit event — e.g. the
 * API's generic net writes `api.<path>` only when the procedure did not
 * record its own event, whatever markers it carries.
 */
export function trackAuditEvents<T>(
	fn: (tracker: AuditEventTracker) => Promise<T>,
): Promise<T> {
	setAuditRecordObserver(observe);
	const tracker: AuditEventTracker = {
		recorded: 0,
		parent: trackers().getStore(),
	};
	return trackers().run(tracker, () => fn(tracker));
}

setAuditContextProvider(provide);
setAuditRecordObserver(observe);
