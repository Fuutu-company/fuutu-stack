import { type AuditLogFilters, listAuditLogsPage } from "@fuutu/db";
import { AUDIT_CATEGORIES } from "@fuutu/logs";
import { z } from "zod";
import { recordIdSchema } from "../../record-id";

/** Filters and cursor every audit-log view accepts. */
export const auditLogQueryInput = z.object({
	categories: z
		.array(z.enum(AUDIT_CATEGORIES))
		.max(AUDIT_CATEGORIES.length)
		.optional(),
	outcome: z.enum(["success", "failure", "denied"]).optional(),
	actorUserId: recordIdSchema.optional(),
	/** Exact id or a bare domain (`org` → every `org.*` event). */
	action: z.string().min(1).max(100).optional(),
	from: z.coerce.date().optional(),
	to: z.coerce.date().optional(),
	cursor: z.string().min(1).max(200).optional(),
	take: z.coerce.number().int().min(1).max(100).default(25),
});
export type AuditLogQueryInput = z.infer<typeof auditLogQueryInput>;

/** What a viewer may see of identifying request data. */
export type AuditLogPrivacy = { showIp: boolean; showUserAgent: boolean };

type Row = Awaited<ReturnType<typeof listAuditLogsPage>>["items"][number];

type Change = { from: unknown; to: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);

/**
 * A row's stored `metadata` split into what it holds: the event's
 * details, the before/after of changed fields and the target's label.
 */
export function splitAuditMetadata(metadata: unknown): {
	details: Record<string, unknown>;
	changes: Record<string, Change> | null;
	targetLabel: string | null;
} {
	if (!isRecord(metadata))
		return { details: {}, changes: null, targetLabel: null };
	const { changes, targetLabel, ...details } = metadata;
	return {
		details,
		changes: isRecord(changes) ? (changes as Record<string, Change>) : null,
		targetLabel: typeof targetLabel === "string" ? targetLabel : null,
	};
}

/**
 * What the event acted on: type, id and a label — the stored label, or a
 * user target's current name (else email), or `null` when none is known
 * (deleted account, pseudonym, old row).
 */
function auditTargetView(
	row: Row,
	targetLabel: string | null,
	former: boolean,
): {
	type: string;
	id: string | null;
	label: string | null;
	/** A user target who is not a member of the reading organization (any more). */
	former?: true;
} | null {
	if (!row.targetType) return null;
	const user = row.targetUser;
	// A user target is labelled only from the account, never from a
	// stored label (a mapper must not put a name on someone's id).
	return {
		type: row.targetType,
		id: row.targetId,
		label: user
			? (user.name ?? user.email)
			: row.targetType === "user"
				? null
				: targetLabel,
		...(former ? { former: true as const } : {}),
	};
}

/** One row as the log views show it — IP and user agent only when allowed. */
export function toAuditLogView(
	row: Row,
	privacy: AuditLogPrivacy,
	options: { formerTargetUser?: boolean } = {},
) {
	const { details, changes, targetLabel } = splitAuditMetadata(row.metadata);
	return {
		id: row.id,
		createdAt: row.createdAt,
		eventId: row.eventId,
		category: row.category,
		severity: row.severity,
		scope: row.scope,
		outcome: row.outcome,
		actorType: row.actorType,
		actorId: row.actorId,
		user: row.user,
		organizationId: row.organizationId,
		targetType: row.targetType,
		targetId: row.targetId,
		target: auditTargetView(
			row,
			targetLabel,
			options.formerTargetUser ?? false,
		),
		/** For user targets: the email next to the name (`target.label`). */
		targetEmail: row.targetUser?.email ?? null,
		source: row.source,
		details,
		changes,
		ip: privacy.showIp ? row.ip : null,
		userAgent: privacy.showUserAgent ? row.userAgent : null,
	};
}
export type AuditLogView = ReturnType<typeof toAuditLogView>;

/** The query filters of `input` (cursor and page size aside). */
export function auditLogFilters(input: AuditLogQueryInput): AuditLogFilters {
	return {
		categories: input.categories,
		outcome: input.outcome,
		actorUserId: input.actorUserId,
		action: input.action,
		from: input.from,
		to: input.to,
	};
}

/** Rows one export may hold — beyond it the file says it is truncated. */
export const AUDIT_EXPORT_MAX_ROWS = 10_000;

/**
 * Every row matching `filters`, newest first, up to `max` — read page by
 * page over the cursor so no single query grows with the export.
 */
export async function collectAuditLogs(
	filters: AuditLogFilters,
	max: number = AUDIT_EXPORT_MAX_ROWS,
): Promise<{ rows: Row[]; truncated: boolean }> {
	const rows: Row[] = [];
	let cursor: string | null = null;
	do {
		const page: Awaited<ReturnType<typeof listAuditLogsPage>> =
			await listAuditLogsPage({
				...filters,
				cursor,
				take: Math.min(500, max - rows.length),
			});
		rows.push(...page.items);
		cursor = page.nextCursor;
	} while (cursor && rows.length < max);
	return { rows, truncated: cursor !== null };
}

const CSV_COLUMNS = [
	"createdAt",
	"eventId",
	"category",
	"outcome",
	"actorType",
	"actorId",
	"userEmail",
	"targetType",
	"targetId",
	"targetLabel",
	"organizationId",
	"source",
	"ip",
	"userAgent",
	"details",
	"changes",
] as const;

/** A CSV cell: quoted, quotes doubled, formula-leading characters defused. */
function csvCell(value: unknown): string {
	if (value === null || value === undefined) return "";
	let text =
		value instanceof Date
			? value.toISOString()
			: typeof value === "object"
				? JSON.stringify(value)
				: String(value);
	// Spreadsheet formula injection (=, +, -, @, tab, CR at the start).
	if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	return `"${text.replaceAll('"', '""')}"`;
}

/** The rows as CSV (RFC 4180, header line first). */
export function auditLogsToCsv(rows: readonly AuditLogView[]): string {
	const lines = rows.map((row) =>
		[
			row.createdAt,
			row.eventId,
			row.category,
			row.outcome,
			row.actorType,
			row.actorId,
			row.user?.email,
			row.targetType,
			row.targetId,
			row.target?.label,
			row.organizationId,
			row.source,
			row.ip,
			row.userAgent,
			Object.keys(row.details).length > 0 ? row.details : null,
			row.changes,
		]
			.map(csvCell)
			.join(","),
	);
	return [CSV_COLUMNS.join(","), ...lines].join("\r\n");
}
