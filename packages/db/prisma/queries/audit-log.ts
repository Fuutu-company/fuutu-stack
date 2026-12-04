import { db, type JsonValue } from "../client";
import type { Prisma } from "../generated/client";

export type AuditLogInput = {
	userId?: string | null;
	organizationId?: string | null;
	action: string;
	ip?: string | null;
	userAgent?: string | null;
	metadata?: JsonValue;
};

export const createAuditLog = (input: AuditLogInput & { createdAt?: Date }) =>
	db.auditLog.create({ data: input });

/** Bulk insert — one statement for a batch of audit rows. */
export const createAuditLogs = (
	inputs: readonly (AuditLogInput & { createdAt?: Date })[],
) =>
	db.auditLog.createMany({
		data: inputs.map((input) => ({
			...input,
			metadata: input.metadata ?? undefined,
		})) as Prisma.AuditLogCreateManyInput[],
	});

export const listAuditLogs = (opts: {
	userId?: string;
	/** With `userId`: only that user's rows inside this organization. */
	organizationId?: string;
	action?: string;
	take?: number;
	skip?: number;
}) => {
	const { userId, organizationId, action, take = 50, skip = 0 } = opts;
	return db.auditLog.findMany({
		where: {
			...(userId ? { userId } : {}),
			...(organizationId ? { organizationId } : {}),
			...(action ? { action } : {}),
		},
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		take,
		skip,
		include: {
			user: { select: { id: true, email: true, name: true } },
		},
	});
};

export const countAuditLogs = (opts: { userId?: string; action?: string }) =>
	db.auditLog.count({
		where: {
			...(opts.userId ? { userId: opts.userId } : {}),
			...(opts.action ? { action: opts.action } : {}),
		},
	});

/**
 * Find audit logs scoped to an organization.
 * Rows recorded before the `organizationId` column existed carry NULL here —
 * only events written via org-scoped call sites appear.
 */
export const findAuditLogsByOrg = (
	organizationId: string,
	opts: {
		action?: string;
		/** Only rows at or after this time (the plan's visible window). */
		since?: Date;
		take?: number;
		skip?: number;
	} = {},
) => {
	const { action, since, take = 50, skip = 0 } = opts;
	const actionFilter = action
		? action.includes(".")
			? { action }
			: { action: { startsWith: `${action}.` } }
		: undefined;
	return db.auditLog.findMany({
		where: {
			organizationId,
			...(actionFilter ? actionFilter : {}),
			...(since ? { createdAt: { gte: since } } : {}),
		},
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		take,
		skip,
		include: {
			user: { select: { id: true, email: true, name: true } },
		},
	});
};

/**
 * Owner scope for `listAuditLogDates`: a user (personal — all of the user's
 * rows), an organization (all rows of that org), or a user inside one
 * organization (that member's own rows in that org only).
 */
export type AuditLogDatesScope =
	| { userId: string; organizationId?: never }
	| { organizationId: string; userId?: string };

/**
 * Action + timestamp of every audit row since `since`, for activity charts.
 * An owner is required — the series must never span tenants.
 */
export const listAuditLogDates = (
	opts: AuditLogDatesScope & { since: Date; take?: number },
) => {
	const { organizationId, userId, since, take = 5000 } = opts;
	if (!organizationId && !userId) {
		throw new Error("listAuditLogDates requires userId or organizationId");
	}
	return db.auditLog.findMany({
		where: {
			...(organizationId ? { organizationId } : {}),
			...(userId ? { userId } : {}),
			createdAt: { gte: since },
		},
		select: { action: true, createdAt: true },
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		take,
	});
};

/**
 * Delete audit rows older than `cutoff`. With `scope`, only the rows of
 * one organization (`organizationId: string`) or the rows without one
 * (`organizationId: null` — system and user rows).
 */
export const deleteAuditLogsBefore = (
	cutoff: Date,
	scope?: { organizationId: string | null },
) =>
	db.auditLog.deleteMany({
		where: {
			createdAt: { lt: cutoff },
			...(scope ? { organizationId: scope.organizationId } : {}),
		},
	});

/** Organizations that have audit rows older than `cutoff` (GROUP BY, no row fetch). */
export const listAuditLogOrganizationIdsBefore = async (
	cutoff: Date,
): Promise<string[]> => {
	const groups = await db.auditLog.groupBy({
		by: ["organizationId"],
		where: { organizationId: { not: null }, createdAt: { lt: cutoff } },
	});
	return groups
		.map((group) => group.organizationId)
		.filter((id): id is string => id !== null);
};

export type AuditLogSearchScope =
	| { userId: string }
	| { organizationId: string };

/**
 * Full-text search over audit logs.
 * `scope` is required — audit logs must never be searched across tenants.
 */
export const searchAuditLogs = (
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
		// Same convention as findAuditLogsByOrg: a dotted action is an
		// exact match, a bare domain matches as a prefix ("user" → "user.*").
		if (action.includes(".")) {
			actionFilter.equals = action;
		} else {
			actionFilter.startsWith = `${action}.`;
		}
	}

	return db.auditLog.findMany({
		where: {
			action: actionFilter,
			...scope,
		},
		take,
		skip,
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});
};

export const countAuditLogsByOrg = (
	organizationId: string,
	opts: { action?: string; since?: Date } = {},
) => {
	const { action, since } = opts;
	const actionFilter = action
		? action.includes(".")
			? { action }
			: { action: { startsWith: `${action}.` } }
		: undefined;
	return db.auditLog.count({
		where: {
			organizationId,
			...(actionFilter ? actionFilter : {}),
			...(since ? { createdAt: { gte: since } } : {}),
		},
	});
};

/**
 * Audit-log filters. `userId`, `organizationId` and `action` match the
 * columns exactly. Support actions (`admin.*`) store the acting admin in
 * `userId` and their targets in `metadata.targetUserId` /
 * `metadata.targetOrganizationId`.
 */
export type AuditLogFilters = {
	userId?: string;
	/** The user who performed the action (the `userId` column). */
	actorUserId?: string;
	organizationId?: string;
	action?: string;
	/** Raw prefix match on `action`, e.g. `"admin."`. */
	actionPrefix?: string;
	targetUserId?: string;
	targetOrganizationId?: string;
	/** Rows by the user plus rows targeting the user. */
	timelineUserId?: string;
	/** Rows of the organization plus support actions targeting it. */
	timelineOrganizationId?: string;
	from?: Date;
	to?: Date;
};

const metadataEquals = (
	key: "targetUserId" | "targetOrganizationId",
	value: string,
): Prisma.AuditLogWhereInput => ({
	metadata: { path: [key], equals: value },
});

const auditLogWhere = (filters: AuditLogFilters): Prisma.AuditLogWhereInput => {
	const where: Prisma.AuditLogWhereInput = {
		...(filters.userId ? { userId: filters.userId } : {}),
		...(filters.organizationId
			? { organizationId: filters.organizationId }
			: {}),
		...(filters.action ? { action: filters.action } : {}),
	};
	const and: Prisma.AuditLogWhereInput[] = [];
	if (filters.actorUserId) and.push({ userId: filters.actorUserId });
	if (filters.actionPrefix) {
		and.push({ action: { startsWith: filters.actionPrefix } });
	}
	if (filters.targetUserId) {
		and.push(metadataEquals("targetUserId", filters.targetUserId));
	}
	if (filters.targetOrganizationId) {
		and.push(
			metadataEquals("targetOrganizationId", filters.targetOrganizationId),
		);
	}
	if (filters.timelineUserId) {
		and.push({
			OR: [
				{ userId: filters.timelineUserId },
				metadataEquals("targetUserId", filters.timelineUserId),
			],
		});
	}
	if (filters.timelineOrganizationId) {
		and.push({
			OR: [
				{ organizationId: filters.timelineOrganizationId },
				metadataEquals("targetOrganizationId", filters.timelineOrganizationId),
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

/** `listAuditLogs` with the support filters (`AuditLogFilters`). */
export const listFilteredAuditLogs = (
	opts: AuditLogFilters & { take?: number; skip?: number },
) => {
	const { take = 50, skip = 0, ...filters } = opts;
	return db.auditLog.findMany({
		where: auditLogWhere(filters),
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		take,
		skip,
		include: {
			user: { select: { id: true, email: true, name: true } },
		},
	});
};

export const countFilteredAuditLogs = (opts: AuditLogFilters) =>
	db.auditLog.count({ where: auditLogWhere(opts) });
