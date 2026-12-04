/**
 * Request context for audit events — server-only (`node:async_hooks`),
 * exported from `@fuutu/logs/server`. Inside `runWithAuditContext()` every
 * `audit.record()` picks up the request's IP, user agent, source, request
 * id and — once the API has authenticated the caller — the actor, so call
 * sites deep in a request (Better Auth hooks, domain code) pass only what
 * the event is about. Explicit input fields always win.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { type AuditRecordInput, setAuditContextProvider } from "./audit-writer";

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

setAuditContextProvider(provide);
