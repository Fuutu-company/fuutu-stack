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

/**
 * A detail field's value type — the writer drops a value of another type:
 * `string`, `number`, `boolean`, `date` (a `Date` or ISO string, stored as
 * ISO), `list` (strings/numbers, at most 50) or `json` (any JSON value,
 * capped like every value).
 */
export type AuditDetailType =
	| "string"
	| "number"
	| "boolean"
	| "date"
	| "list"
	| "json";

export type AuditDetailField = {
	type: AuditDetailType;
	/**
	 * The value identifies a person (an invitee's email, a name). Stored
	 * like the actor: kept, pseudonymized or removed by
	 * `auditConfig.privacy.identity`.
	 */
	personal?: boolean;
};

/** Allowed fields → their type (`"string"`) or `{ type, personal }`. */
export type AuditDetailsSchema = Readonly<
	Record<string, AuditDetailType | AuditDetailField>
>;

export type AuditTargetDefinition = {
	/** Stored as `targetType`, e.g. `invitation`, `api_key`. */
	type: string;
	/**
	 * The label names a person (an invitee's email) — handled like other
	 * personal data. Defaults to `true` for `user`, `member`, `invitation`
	 * and `session` targets.
	 */
	personal?: boolean;
};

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
	/**
	 * What the event acts on — stored as `targetType` with the caller's
	 * `targetId` and `targetLabel` (a name the log shows: the key's name,
	 * the invitee's email, the webhook's host). `user` targets need no
	 * label: the log reads the user's name at display time, so names and
	 * emails of accounts are never copied into it.
	 */
	target?: string | AuditTargetDefinition;
	/**
	 * Allowed detail fields and their types. Anything else is dropped
	 * before any sink sees it, and so is every secret-looking key
	 * (password, token, secret, key material). Omit only for prefix
	 * events whose callers are kit-reviewed.
	 */
	details?: AuditDetailsSchema;
	/**
	 * Fields whose change may be stored as `{ from, to }` (role, plan,
	 * settings). Unchanged fields are left out.
	 */
	changes?: AuditDetailsSchema;
	/** Kept `retention.shortDays` instead of the scope's retention (noisy or sensitive events). */
	retention?: "standard" | "short";
	/** Disabling it in `auditConfig` logs a warning at boot. */
	required?: boolean;
	/** Old ids written before the catalog existed — rewritten on record. */
	legacyIds?: readonly string[];
};

/** Detail keys the writer reserves in the stored row's `metadata`. */
export const AUDIT_RESERVED_DETAIL_KEYS = [
	"changes",
	"targetLabel",
	// Sentence parameters the log views set themselves.
	"actor",
	"target",
] as const;

/** Target types whose id leads to a person. */
const PERSONAL_TARGET_TYPES: ReadonlySet<string> = new Set([
	"user",
	"member",
	"invitation",
	"session",
]);

/** The catalog target as `{ type, personal }`, or `null`. */
export function auditTargetOf(
	definition: Pick<AuditEventDefinition, "target">,
): Required<AuditTargetDefinition> | null {
	const target = definition.target;
	if (!target) return null;
	const type = typeof target === "string" ? target : target.type;
	const personal =
		typeof target === "string" || target.personal === undefined
			? PERSONAL_TARGET_TYPES.has(type)
			: target.personal;
	return { type, personal };
}

/** A schema entry as `{ type, personal }`. */
export function auditDetailField(
	entry: AuditDetailType | AuditDetailField,
): Required<AuditDetailField> {
	return typeof entry === "string"
		? { type: entry, personal: false }
		: { type: entry.type, personal: entry.personal ?? false };
}

/** Typed identity helper for catalog entries. */
export const defineAuditEvent = <const T extends AuditEventDefinition>(
	definition: T,
): T => definition;

const ADMIN_DETAILS = {
	targetUserId: { type: "string", personal: true },
	targetOrganizationId: "string",
	targetInvitationId: { type: "string", personal: true },
	reason: "string",
	changedFields: "list",
	outcome: "string",
	rows: "number",
	/** `admin.billing.*`: the manual plan or credit change, as typed values. */
	billing: "json",
} as const satisfies AuditDetailsSchema;

const ADMIN_CHANGES = {
	role: "string",
	name: "string",
} as const satisfies AuditDetailsSchema;

const MEMBER_DETAILS = { role: "string" } as const satisfies AuditDetailsSchema;

const ORG_DETAILS = {
	name: "string",
	slug: "string",
} as const satisfies AuditDetailsSchema;

const API_KEY_DETAILS = {
	name: "string",
	prefix: "string",
} as const satisfies AuditDetailsSchema;

const INVITATION_TARGET = {
	type: "invitation",
	// The label is the invitee's email.
	personal: true,
} as const satisfies AuditTargetDefinition;

const BILLING_DETAILS = {
	planId: "string",
	status: "string",
	provider: "string",
} as const satisfies AuditDetailsSchema;

export const KIT_AUDIT_EVENTS = [
	// ── auth ────────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "auth.sign_up",
		category: "auth",
		severity: "info",
		scope: "user",
		target: "user",
		details: { method: "string" },
	}),
	defineAuditEvent({
		id: "auth.session.created",
		category: "auth",
		severity: "info",
		scope: "auto",
		details: {
			method: "string",
			impersonatedBy: { type: "string", personal: true },
		},
		legacyIds: ["auth.session_created"],
	}),
	defineAuditEvent({
		id: "auth.sign_in.failed",
		category: "auth",
		severity: "warning",
		scope: "system",
		details: {
			method: "string",
			reason: "string",
			identifierHash: { type: "string", personal: true },
		},
		retention: "short",
	}),
	defineAuditEvent({
		id: "auth.sign_out",
		category: "auth",
		severity: "info",
		scope: "auto",
		details: { impersonatedBy: { type: "string", personal: true } },
	}),
	defineAuditEvent({
		id: "auth.session.revoked",
		category: "auth",
		severity: "notice",
		scope: "user",
		details: { count: "number", all: "boolean" },
	}),
	// ── security (account settings) ────────────────────────────────────
	defineAuditEvent({
		id: "security.password.changed",
		category: "security",
		severity: "notice",
		scope: "user",
		details: {},
	}),
	defineAuditEvent({
		id: "security.password.reset",
		category: "security",
		severity: "notice",
		scope: "user",
		target: "user",
		details: {},
	}),
	defineAuditEvent({
		id: "security.email.changed",
		category: "security",
		severity: "notice",
		scope: "user",
		target: "user",
		details: {},
	}),
	defineAuditEvent({
		id: "security.two_factor.enabled",
		category: "security",
		severity: "notice",
		scope: "user",
		details: {},
	}),
	defineAuditEvent({
		id: "security.two_factor.disabled",
		category: "security",
		severity: "warning",
		scope: "user",
		details: {},
	}),
	defineAuditEvent({
		id: "security.passkey.added",
		category: "security",
		severity: "notice",
		scope: "user",
		target: "passkey",
		details: {},
	}),
	defineAuditEvent({
		id: "security.passkey.removed",
		category: "security",
		severity: "notice",
		scope: "user",
		target: "passkey",
		details: {},
	}),
	defineAuditEvent({
		id: "security.account.deleted",
		category: "security",
		severity: "warning",
		scope: "system",
		target: "user",
		details: {},
	}),
	// ── organizations ──────────────────────────────────────────────────
	defineAuditEvent({
		id: "org.created",
		category: "organizations",
		severity: "info",
		scope: "org",
		target: "organization",
		details: ORG_DETAILS,
		legacyIds: ["org.create"],
	}),
	defineAuditEvent({
		id: "org.updated",
		category: "organizations",
		severity: "info",
		scope: "org",
		target: "organization",
		details: { changedFields: "list" },
		changes: { name: "string", slug: "string", logo: "boolean" },
	}),
	defineAuditEvent({
		id: "org.deleted",
		category: "organizations",
		severity: "critical",
		scope: "org",
		target: "organization",
		details: ORG_DETAILS,
	}),
	// ── members ────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "org.member.added",
		category: "members",
		severity: "notice",
		scope: "org",
		target: "user",
		details: MEMBER_DETAILS,
	}),
	defineAuditEvent({
		id: "org.member.removed",
		category: "members",
		severity: "warning",
		scope: "org",
		target: "user",
		details: MEMBER_DETAILS,
	}),
	defineAuditEvent({
		id: "org.member.left",
		category: "members",
		severity: "notice",
		scope: "org",
		target: "user",
		details: MEMBER_DETAILS,
	}),
	defineAuditEvent({
		id: "org.member.role_changed",
		category: "members",
		severity: "warning",
		scope: "org",
		target: "user",
		details: {},
		changes: { role: "string" },
	}),
	// ── invitations (label: the invitee's email — personal data) ───────
	defineAuditEvent({
		id: "org.invitation.created",
		category: "invitations",
		severity: "info",
		scope: "org",
		target: INVITATION_TARGET,
		details: MEMBER_DETAILS,
		legacyIds: ["org.invite"],
	}),
	defineAuditEvent({
		id: "org.invitation.canceled",
		category: "invitations",
		severity: "info",
		scope: "org",
		target: INVITATION_TARGET,
		details: MEMBER_DETAILS,
	}),
	defineAuditEvent({
		id: "org.invitation.accepted",
		category: "invitations",
		severity: "info",
		scope: "org",
		target: INVITATION_TARGET,
		details: MEMBER_DETAILS,
		legacyIds: ["org.invite.accept"],
	}),
	defineAuditEvent({
		id: "org.invitation.rejected",
		category: "invitations",
		severity: "info",
		scope: "org",
		target: INVITATION_TARGET,
		details: MEMBER_DETAILS,
	}),
	// ── API keys (name and visible prefix — never key material) ────────
	defineAuditEvent({
		id: "api_key.created",
		category: "apiKeys",
		severity: "notice",
		scope: "auto",
		target: "api_key",
		details: { ...API_KEY_DETAILS, scopes: "list", expiresAt: "date" },
	}),
	defineAuditEvent({
		id: "api_key.revoked",
		category: "apiKeys",
		severity: "notice",
		scope: "auto",
		target: "api_key",
		details: API_KEY_DETAILS,
	}),
	defineAuditEvent({
		id: "api_key.deleted",
		category: "apiKeys",
		severity: "notice",
		scope: "auto",
		target: "api_key",
		details: API_KEY_DETAILS,
	}),
	defineAuditEvent({
		id: "api_key.revoked_by_recovery",
		category: "apiKeys",
		severity: "warning",
		scope: "user",
		details: { count: "number", reason: "string" },
		legacyIds: ["auth.api_keys_revoked"],
	}),
	// ── outgoing webhooks (the URL's host only — paths carry tokens) ───
	defineAuditEvent({
		id: "webhook.endpoint.created",
		category: "webhooks",
		severity: "notice",
		scope: "org",
		target: "webhook",
		details: { host: "string", events: "list" },
	}),
	defineAuditEvent({
		id: "webhook.endpoint.updated",
		category: "webhooks",
		severity: "notice",
		scope: "org",
		target: "webhook",
		details: { host: "string", changedFields: "list" },
		changes: { host: "string", events: "list", isActive: "boolean" },
	}),
	defineAuditEvent({
		id: "webhook.endpoint.deleted",
		category: "webhooks",
		severity: "notice",
		scope: "org",
		target: "webhook",
		details: { host: "string", events: "list" },
	}),
	// ── billing ────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "billing.checkout.started",
		category: "billing",
		severity: "info",
		scope: "auto",
		details: {
			planId: "string",
			interval: "string",
			kind: "string",
			seats: "number",
			packageId: "string",
		},
	}),
	defineAuditEvent({
		id: "billing.portal.opened",
		category: "billing",
		severity: "info",
		scope: "auto",
		details: {},
	}),
	defineAuditEvent({
		id: "billing.subscription.created",
		category: "billing",
		severity: "notice",
		scope: "auto",
		target: "subscription",
		details: BILLING_DETAILS,
	}),
	defineAuditEvent({
		id: "billing.subscription.updated",
		category: "billing",
		severity: "notice",
		scope: "auto",
		target: "subscription",
		details: BILLING_DETAILS,
		changes: { planId: "string", status: "string" },
	}),
	defineAuditEvent({
		id: "billing.subscription.canceled",
		category: "billing",
		severity: "warning",
		scope: "auto",
		target: "subscription",
		details: { planId: "string", provider: "string", atPeriodEnd: "boolean" },
	}),
	defineAuditEvent({
		id: "billing.subscription.resumed",
		category: "billing",
		severity: "notice",
		scope: "auto",
		target: "subscription",
		details: { planId: "string", provider: "string" },
	}),
	defineAuditEvent({
		id: "billing.invoice.paid",
		category: "billing",
		severity: "info",
		scope: "auto",
		target: "purchase",
		details: { planId: "string", provider: "string" },
	}),
	// An org admin capped a member or gave them more of a meter.
	defineAuditEvent({
		id: "org.credits.member_allowance_set",
		category: "billing",
		severity: "notice",
		scope: "org",
		target: "user",
		details: { meter: "string", cap: "json", included: "number" },
	}),
	// ── storage ────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "storage.file.deleted",
		category: "storage",
		severity: "info",
		scope: "auto",
		target: "file",
		details: {},
	}),
	// ── audit log itself ───────────────────────────────────────────────
	defineAuditEvent({
		id: "audit.exported",
		category: "audit",
		severity: "notice",
		scope: "auto",
		details: { format: "string", rows: "number" },
	}),
	// ── MCP ────────────────────────────────────────────────────────────
	defineAuditEvent({
		id: "mcp.tool.called",
		category: "mcp",
		severity: "info",
		scope: "auto",
		details: { tool: "string" },
	}),
	// ── support (system admins) ────────────────────────────────────────
	defineAuditEvent({
		id: "admin.user.impersonate_*",
		category: "impersonation",
		severity: "critical",
		scope: "system",
		details: ADMIN_DETAILS,
		required: true,
	}),
	defineAuditEvent({
		id: "admin.*",
		category: "admin",
		severity: "warning",
		scope: "system",
		details: ADMIN_DETAILS,
		changes: ADMIN_CHANGES,
		required: true,
	}),
	// ── automatic safety net: every API mutation without its own event ─
	defineAuditEvent({
		id: "api.*",
		category: "api",
		severity: "info",
		scope: "auto",
		details: { inputKeys: "list", code: "string" },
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

/**
 * What `retention.piiDays` scrubs from stored rows besides IP and user
 * agent: detail fields the catalog marks `personal` that are not account
 * references (an identifier hash, an email — ids such as `targetUserId`
 * stay, like the row's actor), and the label of personal targets (an
 * invitation's label is the invitee's email).
 */
export function auditPiiScrubFields(
	definitions: readonly AuditEventDefinition[] = allAuditEvents(),
): { metadataKeys: string[]; labelTargetTypes: string[] } {
	const keys = new Set<string>();
	const types = new Set<string>();
	const isReference = (key: string) => /(Id|By)$/.test(key);
	for (const definition of definitions) {
		for (const schema of [definition.details, definition.changes]) {
			for (const [key, entry] of Object.entries(schema ?? {})) {
				if (auditDetailField(entry).personal && !isReference(key)) {
					keys.add(key);
				}
			}
		}
		const target = auditTargetOf(definition);
		if (target?.personal) types.add(target.type);
	}
	return {
		metadataKeys: [...keys].sort(),
		labelTargetTypes: [...types].sort(),
	};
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
