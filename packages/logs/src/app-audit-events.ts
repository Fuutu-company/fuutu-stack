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
 *     target: "invoice",       // stored with its id and a label (invoice number)
 *     details: {               // every other field is dropped
 *       amount: "number",
 *       currency: "string",
 *       recipient: { type: "string", personal: true }, // follows privacy.identity
 *     },
 *     changes: { status: "string" }, // stored as { status: { from, to } }
 *   },
 * ] as const satisfies readonly AuditEventDefinition[];
 * ```
 *
 * Record it from an API procedure with a mapper — the actor, organization
 * and request data are filled in:
 *
 * ```ts
 * .use(audited("invoice.sent", {
 *   target: ({ result }) => ({ id: result.id, label: result.number }),
 *   details: ({ input, result }) => ({ amount: result.total, currency: input.currency }),
 * }))
 * ```
 *
 * The log views show the label `audit.events.<id>` and, when present, the
 * sentence `audit.sentences.<id>` (ICU; `{actor}`, `{target}` and every
 * detail field as parameters; `actor`, `target`, `changes` and `targetLabel`
 * are reserved). Add `audit.sentencesShort.<id>` ("{actor} sent an invoice")
 * for rows that lack a value the sentence names.
 *
 * Your API mutations are audited without an entry here (`api.<procedure>`);
 * add one when you want your own id, a target or details.
 */
export const appAuditEvents =
	[] as const satisfies readonly AuditEventDefinition[];
