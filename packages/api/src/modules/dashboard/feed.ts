// Dashboard feed. Mappers copy display-safe fields only: never ip, userAgent, raw metadata, emails,
// invoice URLs or API-key hashes/prefixes.

import {
	canonicalAuditEventId,
	personalFieldsOf,
	resolveAuditEvent,
} from "@fuutu/logs";
import type { AuditLogView } from "../audit-logs/shared";

export type DashboardArea = "users" | "billing" | "ai" | "api";

// Stable i18n keys; anything else is `audit.other`.
const KNOWN_AUDIT_KINDS = [
	"auth.sign_up",
	"auth.session_created",
	"org.create",
	"org.invite",
	"org.invite.accept",
] as const;

type AuditFeedKind = (typeof KNOWN_AUDIT_KINDS)[number] | "audit.other";

export type FeedKind =
	| AuditFeedKind
	| "invoice.paid"
	| "invoice.open"
	| "api_key.created"
	| "credits.consumed";

type SentenceValue = string | number | boolean | (string | number | boolean)[];

/** An audit row's sentence data: only details and changes the catalog does not mark personal. */
export type FeedAuditEvent = {
	eventId: string;
	actorType: string | null;
	/** Never an email or an id; `former` = a user no longer in the organization. */
	target: { label: string | null; former?: true } | null;
	details: Record<string, SentenceValue>;
	changes: Record<
		string,
		{ from: SentenceValue | null; to: SentenceValue | null }
	> | null;
};

export type FeedItem = {
	id: string;
	area: DashboardArea;
	kind: FeedKind;
	actor: string | null;
	at: string;
	amount?: number;
	currency?: string;
	label?: string;
	audit?: FeedAuditEvent;
};

export const FEED_MAX = 8;

const AREA_PREFIXES: Record<DashboardArea, readonly string[]> = {
	users: ["auth", "org", "user", "role", "security"],
	billing: ["payment", "subscription", "invoice", "billing"],
	ai: ["credits", "ai", "chat"],
	api: ["api_key", "webhook", "mcp"],
};

export function areaForAuditAction(action: string): DashboardArea {
	const domain = action.split(".")[0] ?? "";
	for (const [area, prefixes] of Object.entries(AREA_PREFIXES)) {
		if (prefixes.includes(domain)) return area as DashboardArea;
	}
	return "users";
}

const CATALOG_KINDS: Record<string, AuditFeedKind> = {
	"auth.session.created": "auth.session_created",
	"org.created": "org.create",
	"org.invitation.created": "org.invite",
	"org.invitation.accepted": "org.invite.accept",
};

function auditKind(action: string): AuditFeedKind {
	return (
		CATALOG_KINDS[action] ??
		KNOWN_AUDIT_KINDS.find((kind) => kind === action) ??
		"audit.other"
	);
}

type AuditFeedRow = Pick<
	AuditLogView,
	| "id"
	| "eventId"
	| "createdAt"
	| "actorType"
	| "user"
	| "target"
	| "targetEmail"
	| "details"
	| "changes"
>;

const sentenceValue = (value: unknown): SentenceValue | null => {
	const plain = (v: unknown): v is string | number | boolean =>
		typeof v === "string" || typeof v === "number" || typeof v === "boolean";
	if (plain(value)) return value;
	if (Array.isArray(value) && value.every(plain)) return value;
	return null;
};

function auditEventOf(row: AuditFeedRow): FeedAuditEvent {
	const definition = resolveAuditEvent(canonicalAuditEventId(row.eventId));
	const personal = personalFieldsOf(definition);
	const details: FeedAuditEvent["details"] = {};
	for (const [key, raw] of Object.entries(row.details)) {
		const value = sentenceValue(raw);
		if (key in (definition.details ?? {}) && !personal.details.has(key)) {
			if (value !== null) details[key] = value;
		}
	}
	let changes: FeedAuditEvent["changes"] = null;
	for (const [field, change] of Object.entries(row.changes ?? {})) {
		if (!(field in (definition.changes ?? {})) || personal.changes.has(field))
			continue;
		changes ??= {};
		changes[field] = {
			from: sentenceValue(change.from),
			to: sentenceValue(change.to),
		};
	}
	return {
		eventId: row.eventId,
		actorType: row.actorType,
		target: auditTargetName(row, personal.targetLabel),
		details,
		changes,
	};
}

function auditTargetName(
	row: AuditFeedRow,
	personalLabel: boolean,
): FeedAuditEvent["target"] {
	const { target } = row;
	if (!target) return null;
	if (target.former) return { label: null, former: true };
	if (target.type === "user") {
		// A nameless account's label is its email.
		const named = target.label && target.label !== row.targetEmail;
		return { label: named ? target.label : null };
	}
	return { label: personalLabel ? null : target.label };
}

export function auditFeedItem(row: AuditFeedRow): FeedItem {
	return {
		id: `audit:${row.id}`,
		area: areaForAuditAction(row.eventId),
		kind: auditKind(row.eventId),
		actor: row.user?.name ?? null,
		at: row.createdAt.toISOString(),
		audit: auditEventOf(row),
	};
}

type InvoiceRow = {
	id: string;
	status: string;
	amount: unknown;
	currency: string;
	issuedAt: Date;
	paidAt: Date | null;
};

/** Paid and open invoices only. */
export function invoiceEventAt(invoice: InvoiceRow): Date | null {
	if (invoice.status === "paid") return invoice.paidAt ?? invoice.issuedAt;
	if (invoice.status === "open") return invoice.issuedAt;
	return null;
}

export function invoiceFeedItem(invoice: InvoiceRow): FeedItem | null {
	const at = invoiceEventAt(invoice);
	if (!at) return null;
	return {
		id: `invoice:${invoice.id}`,
		area: "billing",
		kind: invoice.status === "paid" ? "invoice.paid" : "invoice.open",
		actor: null,
		at: at.toISOString(),
		amount: Number(invoice.amount),
		currency: invoice.currency,
	};
}

export function apiKeyFeedItem(key: {
	id: string;
	name: string;
	createdAt: Date;
}): FeedItem {
	return {
		id: `api_key:${key.id}`,
		area: "api",
		kind: "api_key.created",
		actor: null,
		at: key.createdAt.toISOString(),
		label: key.name,
	};
}

const CONSUMPTION_SOURCES = new Set([
	"recurring",
	"topup",
	"overage",
	"unlimited",
]);

/** Consumption events only. */
export function isCreditConsumption(event: {
	amount: number;
	source: string;
}): boolean {
	return event.amount > 0 && CONSUMPTION_SOURCES.has(event.source);
}

export function creditFeedItem(event: {
	id: string;
	amount: number;
	createdAt: Date;
}): FeedItem {
	return {
		id: `credit:${event.id}`,
		area: "ai",
		kind: "credits.consumed",
		actor: null,
		at: event.createdAt.toISOString(),
		amount: event.amount,
	};
}

export function mergeFeed(sources: FeedItem[][]): FeedItem[] {
	return sources
		.flat()
		.sort((a, b) => b.at.localeCompare(a.at))
		.slice(0, FEED_MAX);
}
