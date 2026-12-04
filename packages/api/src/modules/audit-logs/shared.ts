import { type AuditLogFilters, listAuditLogsPage } from "@fuutu/db";
import { AUDIT_CATEGORIES } from "@fuutu/logs";
import { z } from "zod";

/** Filters and cursor every audit-log view accepts. */
export const auditLogQueryInput = z.object({
	categories: z
		.array(z.enum(AUDIT_CATEGORIES))
		.max(AUDIT_CATEGORIES.length)
		.optional(),
	outcome: z.enum(["success", "failure", "denied"]).optional(),
	actorUserId: z.string().min(1).max(64).optional(),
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

/** One row as the log views show it — IP and user agent only when allowed. */
export function toAuditLogView(row: Row, privacy: AuditLogPrivacy) {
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
		source: row.source,
		metadata: row.metadata,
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
	"organizationId",
	"source",
	"ip",
	"userAgent",
	"metadata",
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
			row.organizationId,
			row.source,
			row.ip,
			row.userAgent,
			row.metadata,
		]
			.map(csvCell)
			.join(","),
	);
	return [CSV_COLUMNS.join(","), ...lines].join("\r\n");
}
