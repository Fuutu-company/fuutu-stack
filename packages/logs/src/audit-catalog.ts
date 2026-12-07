/**
 * Audit event catalog, browser-safe. App events go in `./app-audit-events.ts`;
 * switch events in `auditConfig`, never at call sites.
 * Docs: observability/logging/audit-events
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

/** Detail value type; the writer drops values of another type. `list` holds at most 50 items. */
export type AuditDetailType =
	| "string"
	| "number"
	| "boolean"
	| "date"
	| "list"
	| "json";

export type AuditDetailField = {
	type: AuditDetailType;
	/** Identifies a person; stored per `auditConfig.privacy.identity`. */
	personal?: boolean;
};

/** Allowed fields → their type (`"string"`) or `{ type, personal }`. */
export type AuditDetailsSchema = Readonly<
	Record<string, AuditDetailType | AuditDetailField>
>;

export type AuditTargetDefinition = {
	/** Stored as `targetType`, e.g. `invitation`, `api_key`. */
	type: string;
	/** The label names a person. Defaults to `true` for `user`, `member`, `invitation`, `session`. */
	personal?: boolean;
};

export type AuditEventDefinition = {
	/** `<area>.<entity>.<verb>`; never rename (add `legacyIds`). A trailing `*` matches by prefix; exact beats longest prefix. */
	id: string;
	category: AuditCategory;
	severity: AuditSeverity;
	/** Readers: `system` admins, plus org admins (`org`) or the user (`user`). `auto` = `org` if the event has an org. */
	scope: AuditScope | "auto";
	/** Stored as `targetType`. `user` targets need no label: names are read at display time, never copied. */
	target?: string | AuditTargetDefinition;
	/** Allowed detail fields. Others and secret-looking keys are dropped before any sink. */
	details?: AuditDetailsSchema;
	/** Fields stored as `{ from, to }` when they change. */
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
	// Name and visible prefix only, never key material.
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
	// Host only: URL paths can carry tokens.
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
	defineAuditEvent({
		id: "org.credits.member_allowance_set",
		category: "billing",
		severity: "notice",
		scope: "org",
		target: "user",
		details: { meter: "string", cap: "json", included: "number" },
	}),
	defineAuditEvent({
		id: "storage.file.deleted",
		category: "storage",
		severity: "info",
		scope: "auto",
		target: "file",
		details: {},
	}),
	defineAuditEvent({
		id: "audit.exported",
		category: "audit",
		severity: "notice",
		scope: "auto",
		details: { format: "string", rows: "number" },
	}),
	defineAuditEvent({
		id: "mcp.tool.called",
		category: "mcp",
		severity: "info",
		scope: "auto",
		details: { tool: "string" },
	}),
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
	// Fallback for every API mutation without its own event.
	defineAuditEvent({
		id: "api.*",
		category: "api",
		severity: "info",
		scope: "auto",
		details: { inputKeys: "list", code: "string" },
		retention: "short",
	}),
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
 * Fields `retention.piiDays` scrubs besides IP and user agent: `personal`
 * details that are not account ids, and labels of personal targets.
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

/** The catalog id plus its legacy ids, for exact-match filters over old rows. */
export function auditEventIdVariants(id: string): string[] {
	const canonical = canonicalAuditEventId(id);
	const definition = allAuditEvents().find((event) => event.id === canonical);
	return [canonical, ...(definition?.legacyIds ?? [])];
}
