function metadataField(metadata: unknown, field: string): string | null {
	if (typeof metadata !== "object" || metadata === null) return null;
	const value = (metadata as Record<string, unknown>)[field];
	return typeof value === "string" && value !== "" ? value : null;
}

type AuditRowTarget = {
	details: unknown;
	targetType?: string | null;
	targetId?: string | null;
};

export const auditReason = (metadata: unknown) =>
	metadataField(metadata, "reason");

/** Older rows: `metadata.targetUserId`. */
export const auditTargetUserId = (row: AuditRowTarget) =>
	(row.targetType === "user" ? row.targetId : null) ??
	metadataField(row.details, "targetUserId");

/** Older rows: `metadata.targetOrganizationId`. */
export const auditTargetOrganizationId = (row: AuditRowTarget) =>
	(row.targetType === "organization" ? row.targetId : null) ??
	metadataField(row.details, "targetOrganizationId");
