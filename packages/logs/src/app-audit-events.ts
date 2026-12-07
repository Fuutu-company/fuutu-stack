import type { AuditEventDefinition } from "./audit-catalog";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 * Add your audit
 * events here; label them via i18n `audit.events.<id with dots as underscores>`.
 * Docs: observability/logging/audit-events
 */
export const appAuditEvents =
	[] as const satisfies readonly AuditEventDefinition[];
