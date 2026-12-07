import {
	type AuditErasureSubject,
	allAuditEvents,
	auditEventIdVariants,
	scrubAuditMetadata,
} from "@fuutu/logs";
import { db, type JsonValue } from "../client";
import type { Prisma } from "../generated/client";

/** One audit row as the writer stores it. */
export type AuditLogInput = {
	/** Catalog id; `action` is accepted for older callers. */
	eventId?: string;
	/** @deprecated Use `eventId`. */
	action?: string;
	category?: string | null;
	severity?: string | null;
	scope?: string | null;
	outcome?: string;
	actorType?: string | null;
	actorId?: string | null;
	userId?: string | null;
	impersonatorId?: string | null;
	organizationId?: string | null;
	targetType?: string | null;
	targetId?: string | null;
	source?: string | null;
	requestId?: string | null;
	ip?: string | null;
	userAgent?: string | null;
	metadata?: JsonValue;
	createdAt?: Date;
	expiresAt?: Date | null;
};

function toData(input: AuditLogInput): Prisma.AuditLogUncheckedCreateInput {
	const { action, eventId, metadata, ...rest } = input;
	return {
		...rest,
		eventId: eventId ?? action ?? "custom.unknown",
		...(metadata === null || metadata === undefined
			? {}
			: { metadata: metadata as Prisma.InputJsonValue }),
	};
}

function withAction<T extends { eventId: string }>(
	row: T,
): T & { action: string } {
	return { ...row, action: row.eventId };
}

/** `userId` is the table's only foreign key. */
const isForeignKeyViolation = (err: unknown) =>
	err instanceof Error && "code" in err && err.code === "P2003";

// The writer flushes after the request, so a deleted account's events can arrive after its
// user row is gone: `userId` becomes NULL (as `onDelete: SetNull` does), `actorId` keeps the id.
async function withoutDeletedUsers<
	T extends { userId?: string | null; metadata?: unknown },
>(rows: T[]): Promise<T[]> {
	const ids = [
		...new Set(rows.flatMap((row) => (row.userId ? [row.userId] : []))),
	];
	if (ids.length === 0) return rows;
	const existing = new Set(
		(
			await db.user.findMany({
				where: { id: { in: ids } },
				select: { id: true },
			})
		).map((user) => user.id),
	);
	return rows.map((row) => {
		if (!row.userId || existing.has(row.userId)) return row;
		const { metadata } = scrubAuditMetadata(row.metadata, {
			userId: row.userId,
		});
		return {
			...row,
			userId: null,
			metadata: (metadata ?? undefined) as T["metadata"],
		};
	});
}

/** Inserts first; only a foreign-key failure (acting user deleted meanwhile) costs a second insert. */
export async function createAuditLog(input: AuditLogInput) {
	const data = toData(input);
	try {
		return await db.auditLog.create({ data });
	} catch (err) {
		if (!isForeignKeyViolation(err)) throw err;
		const [row] = await withoutDeletedUsers([data]);
		return db.auditLog.create({ data: row ?? data });
	}
}

/** Bulk insert; a deleted acting user no longer fails the whole batch. */
export async function createAuditLogs(inputs: readonly AuditLogInput[]) {
	const data = inputs.map(
		(input) => toData(input) as Prisma.AuditLogCreateManyInput,
	);
	try {
		return await db.auditLog.createMany({ data });
	} catch (err) {
		if (!isForeignKeyViolation(err)) throw err;
		return db.auditLog.createMany({ data: await withoutDeletedUsers(data) });
	}
}

const userSelect = { select: { id: true, email: true, name: true } } as const;

type AuditTargetUser = { id: string; email: string; name: string | null };

// The log never copies names or emails; user targets are joined per page.
async function withTargetUsers<
	T extends { targetType: string | null; targetId: string | null },
>(rows: T[]): Promise<(T & { targetUser: AuditTargetUser | null })[]> {
	const ids = [
		...new Set(
			rows
				.filter((row) => row.targetType === "user" && row.targetId)
				.map((row) => row.targetId as string),
		),
	];
	const users = ids.length
		? await db.user.findMany({
				where: { id: { in: ids } },
				select: userSelect.select,
			})
		: [];
	const byId = new Map(users.map((user) => [user.id, user]));
	return rows.map((row) => ({
		...row,
		targetUser:
			row.targetType === "user" && row.targetId
				? (byId.get(row.targetId) ?? null)
				: null,
	}));
}

// Exact id, or for a bare domain without a dot every id under it (`"member"` → `member.*`).
function eventIdFilter(action: string): Prisma.AuditLogWhereInput {
	if (!action.includes(".")) {
		return { eventId: { startsWith: `${action}.` } };
	}
	const variants = auditEventIdVariants(action);
	return variants.length === 1
		? { eventId: action }
		: { eventId: { in: variants } };
}

const WITHOUT_API_NET = {
	NOT: { eventId: { startsWith: "api." } },
} as const satisfies Prisma.AuditLogWhereInput;

export const listAuditLogs = async (opts: {
	userId?: string;
	/** With `userId`: only that user's rows inside this organization. */
	organizationId?: string;
	action?: string;
	/** Leave out the generic `api.<procedure>` rows. */
	withoutApiNet?: boolean;
	take?: number;
	skip?: number;
}) => {
	const {
		userId,
		organizationId,
		action,
		withoutApiNet,
		take = 50,
		skip = 0,
	} = opts;
	const rows = await db.auditLog.findMany({
		where: {
			...(userId ? { userId } : {}),
			...(organizationId ? { organizationId } : {}),
			...(action ? eventIdFilter(action) : {}),
			...(withoutApiNet ? WITHOUT_API_NET : {}),
		},
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		take,
		skip,
		include: { user: userSelect },
	});
	return withTargetUsers(rows.map(withAction));
};

export const countAuditLogs = (opts: { userId?: string; action?: string }) =>
	db.auditLog.count({
		where: {
			...(opts.userId ? { userId: opts.userId } : {}),
			...(opts.action ? eventIdFilter(opts.action) : {}),
		},
	});

/** Audit logs of an organization; rows from before the `organizationId` column are not included. */
export const findAuditLogsByOrg = async (
	organizationId: string,
	opts: {
		action?: string;
		/** Only rows at or after this time (plan window). */
		since?: Date;
		/** Leave out the generic `api.<procedure>` rows. */
		withoutApiNet?: boolean;
		take?: number;
		skip?: number;
	} = {},
) => {
	const { action, since, withoutApiNet, take = 50, skip = 0 } = opts;
	const rows = await db.auditLog.findMany({
		where: {
			organizationId,
			...(action ? eventIdFilter(action) : {}),
			...(since ? { createdAt: { gte: since } } : {}),
			...(withoutApiNet ? WITHOUT_API_NET : {}),
		},
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		take,
		skip,
		include: { user: userSelect },
	});
	return withTargetUsers(rows.map(withAction));
};

/** A user (all their rows), an organization, or a member inside one organization. */
export type AuditLogDatesScope =
	| { userId: string; organizationId?: never }
	| { organizationId: string; userId?: string };

/** Action and timestamp of audit rows since `since`; an owner is required so series never span tenants. */
export const listAuditLogDates = (
	opts: AuditLogDatesScope & { since: Date; take?: number },
) => {
	const { organizationId, userId, since, take = 5000 } = opts;
	if (!organizationId && !userId) {
		throw new Error("listAuditLogDates requires userId or organizationId");
	}
	return db.auditLog
		.findMany({
			where: {
				...(organizationId ? { organizationId } : {}),
				...(userId ? { userId } : {}),
				createdAt: { gte: since },
			},
			select: { eventId: true, createdAt: true },
			orderBy: [{ createdAt: "desc" }, { id: "desc" }],
			take,
		})
		.then((rows) => rows.map(withAction));
};

export type AuditLogDeleteScope = {
	/** One organization, or `null` for rows without one. */
	organizationId?: string | null;
	/** `null` = rows from before the catalog. */
	scopes?: (string | null)[];
	/** Only rows without a stored `expiresAt`. */
	withoutExpiry?: boolean;
};

function deleteScopeWhere(
	scope: AuditLogDeleteScope | undefined,
): Prisma.AuditLogWhereInput {
	if (!scope) return {};
	const where: Prisma.AuditLogWhereInput = {};
	if (scope.organizationId !== undefined) {
		where.organizationId = scope.organizationId;
	}
	if (scope.withoutExpiry) where.expiresAt = null;
	if (scope.scopes) {
		const named = scope.scopes.filter((s): s is string => s !== null);
		const orNull = scope.scopes.includes(null);
		where.OR = [
			...(named.length > 0 ? [{ scope: { in: named } }] : []),
			...(orNull ? [{ scope: null }] : []),
		];
	}
	return where;
}

/** Small batches keep locks and WAL bursts small. */
const DELETE_BATCH = 5000;

async function deleteInBatches(where: Prisma.AuditLogWhereInput) {
	let count = 0;
	for (;;) {
		const ids = await db.auditLog.findMany({
			where,
			select: { id: true },
			take: DELETE_BATCH,
		});
		if (ids.length === 0) break;
		const result = await db.auditLog.deleteMany({
			where: { id: { in: ids.map((row) => row.id) } },
		});
		count += result.count;
		if (ids.length < DELETE_BATCH) break;
	}
	return { count };
}

/** Deletes audit rows older than `cutoff`, optionally limited by `scope`. */
export const deleteAuditLogsBefore = (
	cutoff: Date,
	scope?: AuditLogDeleteScope,
) => deleteInBatches({ createdAt: { lt: cutoff }, ...deleteScopeWhere(scope) });

/** Deletes every row whose stored `expiresAt` has passed. */
export const deleteExpiredAuditLogs = (now: Date = new Date()) =>
	deleteInBatches({ expiresAt: { lt: now } });

/** Scrubs IP, user agent and the PII metadata fields of rows older than `cutoff`; rows stay. */
export const clearAuditLogPiiBefore = async (
	cutoff: Date,
	fields: { metadataKeys: string[]; labelTargetTypes: string[] } = {
		metadataKeys: [],
		labelTargetTypes: [],
	},
): Promise<{ count: number }> => {
	const count = await db.$executeRaw`
		UPDATE app.audit_log SET
			ip = NULL,
			"userAgent" = NULL,
			metadata = CASE
				WHEN metadata IS NULL OR jsonb_typeof(metadata) <> 'object' THEN metadata
				WHEN "targetType" = ANY(${fields.labelTargetTypes}::text[])
					THEN (metadata - ${fields.metadataKeys}::text[]) - 'targetLabel'
				ELSE metadata - ${fields.metadataKeys}::text[]
			END
		WHERE "createdAt" < ${cutoff}
		AND (
			ip IS NOT NULL
			OR "userAgent" IS NOT NULL
			OR (jsonb_typeof(metadata) = 'object' AND (
				metadata ?| ${fields.metadataKeys}::text[]
				OR ("targetType" = ANY(${fields.labelTargetTypes}::text[]) AND metadata ? 'targetLabel')
			))
		)`;
	return { count };
};

/** Organizations with unexpiring rows older than `cutoff`. */
export const listAuditLogOrganizationIdsBefore = async (
	cutoff: Date,
): Promise<string[]> => {
	const groups = await db.auditLog.groupBy({
		by: ["organizationId"],
		where: {
			organizationId: { not: null },
			expiresAt: null,
			createdAt: { lt: cutoff },
		},
	});
	return groups
		.map((group) => group.organizationId)
		.filter((id): id is string => id !== null);
};

/** Which of `ids` still exist as organizations. */
export const listExistingOrganizationIds = async (
	ids: readonly string[],
): Promise<Set<string>> => {
	if (ids.length === 0) return new Set();
	const rows = await db.organization.findMany({
		where: { id: { in: [...ids] } },
		select: { id: true },
	});
	return new Set(rows.map((row) => row.id));
};

export type AuditLogSearchScope =
	| { userId: string }
	| { organizationId: string };

/** Full-text search over audit logs; `scope` is required so search never crosses tenants. */
export const searchAuditLogs = async (
	text: string,
	scope: AuditLogSearchScope,
	opts: { action?: string; take?: number; skip?: number } = {},
) => {
	const { action, take = 50, skip = 0 } = opts;

	const actionFilter: Prisma.StringFilter = {
		contains: text,
		mode: "insensitive",
	};
	if (action) {
		// Dotted action: exact match; bare domain: prefix match.
		if (action.includes(".")) {
			actionFilter.equals = action;
		} else {
			actionFilter.startsWith = `${action}.`;
		}
	}

	const rows = await db.auditLog.findMany({
		where: {
			eventId: actionFilter,
			...scope,
		},
		take,
		skip,
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
	});
	return rows.map(withAction);
};

export const countAuditLogsByOrg = (
	organizationId: string,
	opts: { action?: string; since?: Date } = {},
) => {
	const { action, since } = opts;
	return db.auditLog.count({
		where: {
			organizationId,
			...(action ? eventIdFilter(action) : {}),
			...(since ? { createdAt: { gte: since } } : {}),
		},
	});
};

/** Audit-log filters. Support actions (`admin.*`) store the admin in `userId` and the target in `targetType`/`targetId`. */
export type AuditLogFilters = {
	userId?: string;
	/** The user who performed the action. */
	actorUserId?: string;
	organizationId?: string;
	action?: string;
	/** Raw prefix match on the event id, e.g. `"admin."`. */
	actionPrefix?: string;
	/** `null` = rows from before the catalog. */
	scopes?: (string | null)[];
	categories?: string[];
	outcome?: string;
	targetUserId?: string;
	targetOrganizationId?: string;
	/** Rows by the user plus rows targeting the user. */
	timelineUserId?: string;
	/** Rows of the organization plus support actions targeting it. */
	timelineOrganizationId?: string;
	/** e.g. member sessions hidden from org admins. */
	excludeEventIds?: string[];
	/** Leave out what support did while impersonating. */
	withoutImpersonation?: boolean;
	/** Leave out the generic `api.<procedure>` rows. */
	withoutApiNet?: boolean;
	from?: Date;
	to?: Date;
};

/** Target column match, plus the metadata key older rows used. */
const targetEquals = (
	type: "user" | "organization",
	value: string,
): Prisma.AuditLogWhereInput => ({
	OR: [
		{ targetType: type, targetId: value },
		{
			metadata: {
				path: [type === "user" ? "targetUserId" : "targetOrganizationId"],
				equals: value,
			},
		},
	],
});

// Rows from before the catalog have no `category`: match them by event id.
function categoryFilter(categories: string[]): Prisma.AuditLogWhereInput {
	const events = allAuditEvents().filter((event) =>
		categories.includes(event.category),
	);
	const exact = events
		.filter((event) => !event.id.endsWith("*"))
		.flatMap((event) => [event.id, ...(event.legacyIds ?? [])]);
	const prefixes = events
		.filter((event) => event.id.endsWith("*"))
		.map((event) => event.id.slice(0, -1));
	const legacy: Prisma.AuditLogWhereInput[] = [
		...(exact.length > 0 ? [{ eventId: { in: exact } }] : []),
		...prefixes.map((prefix) => ({ eventId: { startsWith: prefix } })),
	];
	return {
		OR: [
			{ category: { in: categories } },
			...(legacy.length > 0 ? [{ category: null, OR: legacy }] : []),
		],
	};
}

export const auditLogWhere = (
	filters: AuditLogFilters,
): Prisma.AuditLogWhereInput => {
	const where: Prisma.AuditLogWhereInput = {
		...(filters.userId ? { userId: filters.userId } : {}),
		...(filters.organizationId
			? { organizationId: filters.organizationId }
			: {}),
		...(filters.outcome ? { outcome: filters.outcome } : {}),
	};
	const and: Prisma.AuditLogWhereInput[] = [];
	if (filters.categories?.length) and.push(categoryFilter(filters.categories));
	if (filters.action) and.push(eventIdFilter(filters.action));
	if (filters.actorUserId) and.push({ userId: filters.actorUserId });
	if (filters.actionPrefix) {
		and.push({ eventId: { startsWith: filters.actionPrefix } });
	}
	if (filters.scopes) {
		const named = filters.scopes.filter((s): s is string => s !== null);
		and.push({
			OR: [
				...(named.length > 0 ? [{ scope: { in: named } }] : []),
				...(filters.scopes.includes(null) ? [{ scope: null }] : []),
			],
		});
	}
	if (filters.withoutImpersonation) and.push({ impersonatorId: null });
	if (filters.withoutApiNet) and.push(WITHOUT_API_NET);
	if (filters.excludeEventIds?.length) {
		and.push({
			eventId: {
				notIn: filters.excludeEventIds.flatMap(auditEventIdVariants),
			},
		});
	}
	if (filters.targetUserId) {
		and.push(targetEquals("user", filters.targetUserId));
	}
	if (filters.targetOrganizationId) {
		and.push(targetEquals("organization", filters.targetOrganizationId));
	}
	if (filters.timelineUserId) {
		and.push({
			OR: [
				{ userId: filters.timelineUserId },
				targetEquals("user", filters.timelineUserId),
			],
		});
	}
	if (filters.timelineOrganizationId) {
		and.push({
			OR: [
				{ organizationId: filters.timelineOrganizationId },
				targetEquals("organization", filters.timelineOrganizationId),
			],
		});
	}
	if (filters.from || filters.to) {
		and.push({
			createdAt: {
				...(filters.from ? { gte: filters.from } : {}),
				...(filters.to ? { lte: filters.to } : {}),
			},
		});
	}
	return and.length > 0 ? { ...where, AND: and } : where;
};

export const listFilteredAuditLogs = async (
	opts: AuditLogFilters & { take?: number; skip?: number },
) => {
	const { take = 50, skip = 0, ...filters } = opts;
	const rows = await db.auditLog.findMany({
		where: auditLogWhere(filters),
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		take,
		skip,
		include: { user: userSelect },
	});
	return withTargetUsers(rows.map(withAction));
};

export const countFilteredAuditLogs = (opts: AuditLogFilters) =>
	db.auditLog.count({ where: auditLogWhere(opts) });

/** Organization activity chart with the audit-log filters; the organization is required. */
export const listFilteredAuditLogDates = (
	opts: AuditLogFilters & { organizationId: string; take?: number },
) => {
	const { take = 5000, ...filters } = opts;
	if (!filters.organizationId) {
		throw new Error("listFilteredAuditLogDates requires organizationId");
	}
	return db.auditLog
		.findMany({
			where: auditLogWhere(filters),
			select: { eventId: true, createdAt: true },
			orderBy: [{ createdAt: "desc" }, { id: "desc" }],
			take,
		})
		.then((rows) => rows.map(withAction));
};

/** Opaque keyset cursor: the last row's time and id. */
export function encodeAuditCursor(row: {
	createdAt: Date;
	id: string;
}): string {
	return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString(
		"base64url",
	);
}

function decodeAuditCursor(
	cursor: string,
): { createdAt: Date; id: string } | null {
	const [at, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
	const createdAt = at ? new Date(at) : null;
	if (!createdAt || Number.isNaN(createdAt.getTime()) || !id) return null;
	return { createdAt, id };
}

/** One page of audit rows, newest first, by keyset cursor (no OFFSET, no COUNT); `nextCursor: null` = last page. */
export const listAuditLogsPage = async (
	opts: AuditLogFilters & { cursor?: string | null; take?: number },
) => {
	const { cursor, take = 50, ...filters } = opts;
	const after = cursor ? decodeAuditCursor(cursor) : null;
	const where = auditLogWhere(filters);
	const rows = await db.auditLog.findMany({
		where: after
			? {
					AND: [
						where,
						{
							OR: [
								{ createdAt: { lt: after.createdAt } },
								{ createdAt: after.createdAt, id: { lt: after.id } },
							],
						},
					],
				}
			: where,
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		take: take + 1,
		include: { user: userSelect },
	});
	const items = await withTargetUsers(rows.slice(0, take).map(withAction));
	const last = items.at(-1);
	return {
		items,
		nextCursor: rows.length > take && last ? encodeAuditCursor(last) : null,
	};
};

const likeLiteral = (value: string) => value.replace(/[\\%_]/g, "\\$&");

const ERASE_BATCH = 500;

/**
 * Erases one person's email and account id from audit rows (account deletion, erasure request).
 * Returns the rows changed; with `dryRun` the rows that would change.
 */
export async function eraseAuditPersonalData(
	subject: AuditErasureSubject,
	options: { dryRun?: boolean } = {},
): Promise<{ rows: number }> {
	const email = subject.email?.trim() || null;
	const userId = subject.userId?.trim() || null;
	if (!email && !userId) return { rows: 0 };
	const emailPattern = email ? `%${likeLiteral(email)}%` : null;
	const idPattern = userId ? `%${likeLiteral(userId)}%` : null;
	let rows = 0;
	let after = "";
	for (;;) {
		// Candidates only; `scrubAuditMetadata` does the exact check on whole values.
		const batch = await db.$queryRaw<{ id: string; metadata: unknown }[]>`
			SELECT id, metadata FROM app.audit_log
			WHERE metadata IS NOT NULL AND id > ${after}
			AND (
				(${emailPattern}::text IS NOT NULL AND metadata::text ILIKE ${emailPattern})
				OR (${idPattern}::text IS NOT NULL AND metadata::text LIKE ${idPattern})
			)
			ORDER BY id
			LIMIT ${ERASE_BATCH}`;
		if (batch.length === 0) break;
		if (options.dryRun) {
			rows += batch.filter(
				(row) => scrubAuditMetadata(row.metadata, { email, userId }).changed,
			).length;
		}
		const updates = batch.flatMap((row) => {
			if (options.dryRun) return [];
			const result = scrubAuditMetadata(row.metadata, { email, userId });
			return result.changed
				? [
						db.auditLog.update({
							where: { id: row.id },
							data: {
								metadata: (result.metadata ??
									undefined) as Prisma.InputJsonValue,
							},
						}),
					]
				: [];
		});
		if (updates.length > 0) {
			await db.$transaction(updates);
			rows += updates.length;
		}
		after = batch[batch.length - 1]?.id ?? after;
		if (batch.length < ERASE_BATCH) break;
	}
	return { rows };
}
