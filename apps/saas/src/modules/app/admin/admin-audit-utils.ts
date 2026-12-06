function metadataField(metadata: unknown, field: string): string | null {
	if (typeof metadata !== "object" || metadata === null) return null;
	const value = (metadata as Record<string, unknown>)[field];
	return typeof value === "string" && value !== "" ? value : null;
}

/** An audit row as the admin views read it (`details`: the stored metadata without target label and changes). */
type AuditRowTarget = {
	details: unknown;
	targetType?: string | null;
	targetId?: string | null;
};

/** The support reason (`metadata.reason`) of an audit row, if it has one. */
export const auditReason = (metadata: unknown) =>
	metadataField(metadata, "reason");

/** The user an action targeted (`targetType: "user"`; older rows: `metadata.targetUserId`). */
export const auditTargetUserId = (row: AuditRowTarget) =>
	(row.targetType === "user" ? row.targetId : null) ??
	metadataField(row.details, "targetUserId");

/** The organization an action targeted (`targetType: "organization"`; older rows: `metadata.targetOrganizationId`). */
export const auditTargetOrganizationId = (row: AuditRowTarget) =>
	(row.targetType === "organization" ? row.targetId : null) ??
	metadataField(row.details, "targetOrganizationId");
