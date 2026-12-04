import type { AuditEventDefinition } from "./audit-catalog";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * Your audit events, next to the kit's (`./audit-catalog.ts`). Each id is
 * then typed for `audit.record(id, …)`, switchable in `auditConfig`
 * (`events`, or its `category`) and labelled in the log views through the
 * i18n key `audit.events.<id with dots as underscores>`.
 *
 * ```ts
 * export const appAuditEvents = [
 *   {
 *     id: "invoice.sent",
 *     category: "custom",
 *     severity: "info",
 *     scope: "org",            // org admins see it in their audit log
 *     target: "invoice",
 *     metadata: ["amount", "currency"], // every other key is dropped
 *   },
 * ] as const satisfies readonly AuditEventDefinition[];
 * ```
 *
 * Your API mutations are audited without an entry here (`api.<procedure>`);
 * add one when you want your own id, a target or metadata.
 */
export const appAuditEvents =
	[] as const satisfies readonly AuditEventDefinition[];
