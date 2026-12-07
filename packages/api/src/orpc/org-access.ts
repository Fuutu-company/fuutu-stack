import { type KnownPermission, orgCan } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import {
	assertApiKeyOrgScope,
	type FullOrganization,
	getOrgOrNull,
	type OrgMember,
	resolveOrgForAccess,
} from "./middleware/authorize";

export { type FullOrganization, getOrgOrNull, type OrgMember };

/** Pass `context` so API-key requests resolve orgs via the DB and keep their org pinning. */
export type OrgAccessContext = {
	headers?: Headers;
	apiKey?: { organizationId: string | null } | null;
};

/** Whether the member's org role grants `permission`, without throwing. */
export function memberHasOrgPermission(
	member: { role: string | null | undefined },
	permission: KnownPermission,
): boolean {
	// Kit roles + app roles (app-org-roles.ts).
	return orgCan(member.role, permission);
}

export function requireOrgPermission(
	member: { role: string | null | undefined },
	permission: KnownPermission,
): void {
	if (!memberHasOrgPermission(member, permission)) {
		throw new ORPCError("FORBIDDEN", { message: "Insufficient permissions" });
	}
}

/** The org and the caller's membership; FORBIDDEN for non-members, no permission check. */
export async function requireOrgMemberAccess(
	organizationId: string,
	userId: string,
	access?: OrgAccessContext,
): Promise<{ org: FullOrganization; member: OrgMember }> {
	assertApiKeyOrgScope(access?.apiKey ?? null, organizationId);
	const org = await resolveOrgForAccess(
		organizationId,
		access?.headers,
		access?.apiKey ?? null,
	);
	if (!org) {
		throw new ORPCError("NOT_FOUND", { message: "Organization not found" });
	}
	const member = org.members?.find((m: OrgMember) => m.userId === userId);
	if (!member) {
		throw new ORPCError("FORBIDDEN", { message: "Not a member" });
	}
	return { org, member };
}

export async function requireOrgPermissionAccess(
	organizationId: string,
	userId: string,
	permission: KnownPermission,
	access?: OrgAccessContext,
): Promise<FullOrganization> {
	const { org, member } = await requireOrgMemberAccess(
		organizationId,
		userId,
		access,
	);
	requireOrgPermission(member, permission);
	return org;
}
