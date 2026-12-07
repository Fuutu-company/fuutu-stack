import {
	hasOrgPermission,
	type KnownPermission,
	ORG_POLICY,
	OrgAccessControl,
	toOrgRole,
} from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import {
	assertApiKeyOrgScope,
	type FullOrganization,
	getOrgOrNull,
	type OrgMember,
	resolveOrgForAccess,
} from "./middleware/authorize";

export { type FullOrganization, getOrgOrNull, type OrgMember };

const orgAC = new OrgAccessControl(ORG_POLICY);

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
	return hasOrgPermission(orgAC, toOrgRole(member.role), permission);
}

export function requireOrgPermission(
	member: { role: string | null | undefined },
	permission: KnownPermission,
): void {
	if (!memberHasOrgPermission(member, permission)) {
		throw new ORPCError("FORBIDDEN", { message: "Insufficient permissions" });
	}
}

export async function requireOrgPermissionAccess(
	organizationId: string,
	userId: string,
	permission: KnownPermission,
	access?: OrgAccessContext,
): Promise<FullOrganization> {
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
	requireOrgPermission(member, permission);
	return org;
}
