import { type AuditLogFilters, listAuditLogsPage } from "@fuutu/db";
import { AUDIT_CATEGORIES } from "@fuutu/logs";
import { z } from "zod";
import { recordIdSchema } from "../../record-id";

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

export type AuditLogPrivacy = { showIp: boolean; showUserAgent: boolean };

type Row = Awaited<ReturnType<typeof listAuditLogsPage>>["items"][number];

type Change = { from: unknown; to: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);

/** Splits stored `metadata` into details, changes and the target's label. */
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

function auditTargetView(
	row: Row,
	targetLabel: string | null,
	former: boolean,
): {
	type: string;
	id: string | null;
	label: string | null;
	/** A user target no longer in the reading organization. */
	former?: true;
} | null {
	if (!row.targetType) return null;
	const user = row.targetUser;
	// Labelled only from the account: a mapper must not put a name on someone's id.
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

/** One row as the log views show it; IP and user agent only when allowed. */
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
		targetEmail: row.targetUser?.email ?? null,
		source: row.source,
		details,
		changes,
		ip: privacy.showIp ? row.ip : null,
		userAgent: privacy.showUserAgent ? row.userAgent : null,
	};
}
export type AuditLogView = ReturnType<typeof toAuditLogView>;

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

/** Beyond it the file says it is truncated. */
export const AUDIT_EXPORT_MAX_ROWS = 10_000;

/** Matching rows, newest first, read page by page so no single query grows with the export. */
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

/** RFC 4180 CSV, header line first. */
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
