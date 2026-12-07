/** Server-only request context that every `audit.record()` inside a request picks up. */
import { AsyncLocalStorage } from "node:async_hooks";
import {
	type AuditRecordInput,
	setAuditContextProvider,
	setAuditRecordObserver,
} from "./audit-writer";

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

/** One store per process, shared by every Next.js bundle. */
function storage(): AsyncLocalStorage<AuditRequestContext> {
	const scope = globalThis as typeof globalThis & {
		[STORE_KEY]?: AsyncLocalStorage<AuditRequestContext>;
	};
	scope[STORE_KEY] ??= new AsyncLocalStorage<AuditRequestContext>();
	return scope[STORE_KEY];
}

const provide = () => storage().getStore();

export function runWithAuditContext<T>(
	context: AuditRequestContext,
	fn: () => T,
): T {
	// Re-registered on every request: cheap, and survives a writer reset.
	setAuditContextProvider(provide);
	return storage().run({ ...context }, fn);
}

/** No-op outside `runWithAuditContext`. */
export function setAuditContext(patch: AuditRequestContext): void {
	const store = storage().getStore();
	if (store) Object.assign(store, patch);
}

export function getAuditContext(): AuditRequestContext | undefined {
	return storage().getStore();
}

export type AuditEventTracker = {
	/** Includes events the config disables. */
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

/** Lets the caller see whether `fn` recorded an audit event (the generic `api.*` net relies on it). */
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
