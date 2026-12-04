/**
 * Audit event catalog — every event the kit writes, as data. Your own
 * events go in `./app-audit-events.ts` (app-owned); both are switched on
 * and off in `auditConfig` (`./audit-config.ts`), never at call sites.
 *
 * Browser-safe: no server imports.
 */
import { appAuditEvents } from "./app-audit-events";
import type { AuditScope, AuditSeverity } from "./types";

export const AUDIT_CATEGORIES = [
	"auth",
	"security",
	"organizations",
	"members",
	"invitations",
	"billing",
	"apiKeys",
	"webhooks",
	"storage",
	"admin",
	"impersonation",
	"mcp",
	"api",
	"audit",
	"system",
	"custom",
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export type AuditEventDefinition = {
	/**
	 * `<area>.<entity>.<verb>`, stable — never renamed (add `legacyIds`
	 * instead). An id ending in `*` matches every id with that prefix
	 * (`api.*`); the longest matching prefix wins over shorter ones and an
	 * exact id wins over every prefix.
	 */
	id: string;
	category: AuditCategory;
	severity: AuditSeverity;
	/**
	 * Who may read it: `system` (system admins), `org` (also the org's
	 * admins), `user` (also the user). `auto` = `org` when the event has an
	 * organization, else `user`.
	 */
	scope: AuditScope | "auto";
	/** What the event acts on — stored as `targetType` with the caller's `targetId`. */
	target?: string;
	/**
	 * Allowed metadata keys. Anything else is dropped before any sink sees
	 * it. Omit only for prefix events whose callers are kit-reviewed.
	 */
	metadata?: readonly string[];
	/** Kept `retention.shortDays` instead of the scope's retention (noisy or sensitive events). */
	retention?: "standard" | "short";
	/** Disabling it in `auditConfig` logs a warning at boot. */
	required?: boolean;
	/** Old ids written before the catalog existed — rewritten on record. */
	legacyIds?: readonly string[];
};

/** Typed identity helper for catalog entries. */
export const defineAuditEvent = <const T extends AuditEventDefinition>(
	definition: T,
): T => definition;

const ADMIN_METADATA = [
	"targetUserId",
	"targetOrganizationId",
	"targetInvitationId",
	"reason",
	"changedFields",
	"outcome",
] as const;

export const KIT_AUDIT_EVENTS = [
	// ── auth ────────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "auth.sign_up",
		category: "auth",
		severity: "info",
		scope: "user",
		metadata: ["method"],
	}),
	defineAuditEvent({
		id: "auth.session.created",
		category: "auth",
		severity: "info",
		scope: "auto",
		metadata: ["method", "impersonatedBy"],
		legacyIds: ["auth.session_created"],
	}),
	defineAuditEvent({
		id: "auth.sign_in.failed",
		category: "auth",
		severity: "warning",
		scope: "system",
		metadata: ["method", "reason", "identifierHash"],
		retention: "short",
	}),
	defineAuditEvent({
		id: "auth.sign_out",
		category: "auth",
		severity: "info",
		scope: "auto",
		metadata: ["impersonatedBy"],
	}),
	defineAuditEvent({
		id: "auth.session.revoked",
		category: "auth",
		severity: "notice",
		scope: "user",
		metadata: ["count", "all"],
	}),
	// ── security (account settings) ────────────────────────────────────
	defineAuditEvent({
		id: "security.password.changed",
		category: "security",
		severity: "notice",
		scope: "user",
	}),
	defineAuditEvent({
		id: "security.password.reset",
		category: "security",
		severity: "notice",
		scope: "user",
	}),
	defineAuditEvent({
		id: "security.email.changed",
		category: "security",
		severity: "notice",
		scope: "user",
	}),
	defineAuditEvent({
		id: "security.two_factor.enabled",
		category: "security",
		severity: "notice",
		scope: "user",
	}),
	defineAuditEvent({
		id: "security.two_factor.disabled",
		category: "security",
		severity: "warning",
		scope: "user",
	}),
	defineAuditEvent({
		id: "security.passkey.added",
		category: "security",
		severity: "notice",
		scope: "user",
	}),
	defineAuditEvent({
		id: "security.passkey.removed",
		category: "security",
		severity: "notice",
		scope: "user",
	}),
	defineAuditEvent({
		id: "security.account.deleted",
		category: "security",
		severity: "warning",
		scope: "system",
	}),
	// ── organizations ──────────────────────────────────────────────────
	defineAuditEvent({
		id: "org.created",
		category: "organizations",
		severity: "info",
		scope: "org",
		target: "organization",
		legacyIds: ["org.create"],
	}),
	defineAuditEvent({
		id: "org.updated",
		category: "organizations",
		severity: "info",
		scope: "org",
		target: "organization",
		metadata: ["changedFields"],
	}),
	defineAuditEvent({
		id: "org.deleted",
		category: "organizations",
		severity: "critical",
		scope: "org",
		target: "organization",
	}),
	// ── members ────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "org.member.added",
		category: "members",
		severity: "notice",
		scope: "org",
		target: "user",
		metadata: ["role"],
	}),
	defineAuditEvent({
		id: "org.member.removed",
		category: "members",
		severity: "warning",
		scope: "org",
		target: "user",
		metadata: ["role"],
	}),
	defineAuditEvent({
		id: "org.member.left",
		category: "members",
		severity: "notice",
		scope: "org",
		target: "user",
		metadata: ["role"],
	}),
	defineAuditEvent({
		id: "org.member.role_changed",
		category: "members",
		severity: "warning",
		scope: "org",
		target: "user",
		metadata: ["fromRole", "toRole"],
	}),
	// ── invitations (the invitee's email is never stored) ──────────────
	defineAuditEvent({
		id: "org.invitation.created",
		category: "invitations",
		severity: "info",
		scope: "org",
		target: "invitation",
		metadata: ["role"],
		legacyIds: ["org.invite"],
	}),
	defineAuditEvent({
		id: "org.invitation.canceled",
		category: "invitations",
		severity: "info",
		scope: "org",
		target: "invitation",
	}),
	defineAuditEvent({
		id: "org.invitation.accepted",
		category: "invitations",
		severity: "info",
		scope: "org",
		target: "invitation",
		metadata: ["role"],
		legacyIds: ["org.invite.accept"],
	}),
	defineAuditEvent({
		id: "org.invitation.rejected",
		category: "invitations",
		severity: "info",
		scope: "org",
		target: "invitation",
	}),
	// ── API keys ───────────────────────────────────────────────────────
	defineAuditEvent({
		id: "api_key.created",
		category: "apiKeys",
		severity: "notice",
		scope: "auto",
		target: "api_key",
		metadata: ["scopes", "expiresAt"],
	}),
	defineAuditEvent({
		id: "api_key.revoked",
		category: "apiKeys",
		severity: "notice",
		scope: "auto",
		target: "api_key",
	}),
	defineAuditEvent({
		id: "api_key.deleted",
		category: "apiKeys",
		severity: "notice",
		scope: "auto",
		target: "api_key",
	}),
	defineAuditEvent({
		id: "api_key.revoked_by_recovery",
		category: "apiKeys",
		severity: "warning",
		scope: "user",
		metadata: ["count", "reason"],
		legacyIds: ["auth.api_keys_revoked"],
	}),
	// ── outgoing webhooks ──────────────────────────────────────────────
	defineAuditEvent({
		id: "webhook.endpoint.created",
		category: "webhooks",
		severity: "notice",
		scope: "org",
		target: "webhook",
		metadata: ["events"],
	}),
	defineAuditEvent({
		id: "webhook.endpoint.updated",
		category: "webhooks",
		severity: "notice",
		scope: "org",
		target: "webhook",
		metadata: ["changedFields"],
	}),
	defineAuditEvent({
		id: "webhook.endpoint.deleted",
		category: "webhooks",
		severity: "notice",
		scope: "org",
		target: "webhook",
	}),
	// ── billing ────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "billing.checkout.started",
		category: "billing",
		severity: "info",
		scope: "auto",
		metadata: ["planId", "interval", "kind"],
	}),
	defineAuditEvent({
		id: "billing.portal.opened",
		category: "billing",
		severity: "info",
		scope: "auto",
	}),
	defineAuditEvent({
		id: "billing.subscription.created",
		category: "billing",
		severity: "notice",
		scope: "auto",
		target: "subscription",
		metadata: ["planId", "status", "provider"],
	}),
	defineAuditEvent({
		id: "billing.subscription.updated",
		category: "billing",
		severity: "notice",
		scope: "auto",
		target: "subscription",
		metadata: ["planId", "status", "provider"],
	}),
	defineAuditEvent({
		id: "billing.subscription.canceled",
		category: "billing",
		severity: "warning",
		scope: "auto",
		target: "subscription",
		metadata: ["planId", "provider", "atPeriodEnd"],
	}),
	defineAuditEvent({
		id: "billing.subscription.resumed",
		category: "billing",
		severity: "notice",
		scope: "auto",
		target: "subscription",
		metadata: ["planId", "provider"],
	}),
	defineAuditEvent({
		id: "billing.invoice.paid",
		category: "billing",
		severity: "info",
		scope: "auto",
		target: "purchase",
		metadata: ["planId", "provider"],
	}),
	// ── storage ────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "storage.file.deleted",
		category: "storage",
		severity: "info",
		scope: "auto",
		target: "file",
	}),
	// ── audit log itself ───────────────────────────────────────────────
	defineAuditEvent({
		id: "audit.exported",
		category: "audit",
		severity: "notice",
		scope: "auto",
		metadata: ["format", "rows"],
	}),
	// ── MCP ────────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "mcp.tool.called",
		category: "mcp",
		severity: "info",
		scope: "auto",
		metadata: ["tool"],
	}),
	// ── support (system admins) ────────────────────────────────────────
	defineAuditEvent({
		id: "admin.user.impersonate_*",
		category: "impersonation",
		severity: "critical",
		scope: "system",
		metadata: ADMIN_METADATA,
		required: true,
	}),
	defineAuditEvent({
		id: "admin.*",
		category: "admin",
		severity: "warning",
		scope: "system",
		metadata: ADMIN_METADATA,
		required: true,
	}),
	// ── automatic safety net: every API mutation without its own event ─
	defineAuditEvent({
		id: "api.*",
		category: "api",
		severity: "info",
		scope: "auto",
		metadata: ["inputKeys", "code"],
		retention: "short",
	}),
	// ── scheduled jobs and provider syncs ──────────────────────────────
	defineAuditEvent({
		id: "system.*",
		category: "system",
		severity: "info",
		scope: "system",
	}),
] as const satisfies readonly AuditEventDefinition[];

type IdOf<D> = D extends { id: infer I extends string }
	? I extends `${infer P}*`
		? `${P}${string}`
		: I
	: never;

/** Every id the catalog knows — kit and app events, prefix events expanded. */
export type AuditEventId =
	| IdOf<(typeof KIT_AUDIT_EVENTS)[number]>
	| IdOf<(typeof appAuditEvents)[number]>;

/** A known id, or any `custom.*` id for one-off events outside the catalog. */
export type AuditEventIdInput = AuditEventId | `custom.${string}`;

/** Fallback for ids outside the catalog — recorded under `custom`. */
const CUSTOM_EVENT: AuditEventDefinition = {
	id: "custom.*",
	category: "custom",
	severity: "info",
	scope: "auto",
};

type Catalog = {
	exact: Map<string, AuditEventDefinition>;
	prefixes: { prefix: string; definition: AuditEventDefinition }[];
	legacy: Map<string, string>;
};

let catalog: Catalog | null = null;

function buildCatalog(
	definitions: readonly AuditEventDefinition[] = allAuditEvents(),
): Catalog {
	const exact = new Map<string, AuditEventDefinition>();
	const prefixes: Catalog["prefixes"] = [];
	const legacy = new Map<string, string>();
	for (const definition of definitions) {
		if (definition.id.endsWith("*")) {
			prefixes.push({ prefix: definition.id.slice(0, -1), definition });
		} else {
			exact.set(definition.id, definition);
		}
		for (const old of definition.legacyIds ?? [])
			legacy.set(old, definition.id);
	}
	prefixes.sort((a, b) => b.prefix.length - a.prefix.length);
	return { exact, prefixes, legacy };
}

/** Kit events plus the app's (`app-audit-events.ts`); app ids win on a clash. */
export function allAuditEvents(): readonly AuditEventDefinition[] {
	const app: readonly AuditEventDefinition[] = appAuditEvents;
	const appIds = new Set(app.map((event) => event.id));
	return [...KIT_AUDIT_EVENTS.filter((event) => !appIds.has(event.id)), ...app];
}

/** The catalog id for `id` — a legacy id is rewritten to its current one. */
export function canonicalAuditEventId(id: string): string {
	catalog ??= buildCatalog();
	return catalog.legacy.get(id) ?? id;
}

/** The definition that applies to `id` (exact, else longest prefix, else `custom`). */
export function resolveAuditEvent(id: string): AuditEventDefinition {
	catalog ??= buildCatalog();
	const exact = catalog.exact.get(id);
	if (exact) return exact;
	for (const { prefix, definition } of catalog.prefixes) {
		if (id.startsWith(prefix)) return definition;
	}
	return CUSTOM_EVENT;
}

/** Whether `id` is in the catalog (exactly or through a prefix event). */
export function isKnownAuditEvent(id: string): boolean {
	return resolveAuditEvent(id) !== CUSTOM_EVENT;
}

/**
 * Every id a stored row of `id` can carry: its catalog id plus the legacy
 * ids written before the catalog — for exact-match filters over old rows.
 */
export function auditEventIdVariants(id: string): string[] {
	const canonical = canonicalAuditEventId(id);
	const definition = allAuditEvents().find((event) => event.id === canonical);
	return [canonical, ...(definition?.legacyIds ?? [])];
}
