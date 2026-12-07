import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import {
	memberHasOrgPermission,
	type OrgAccessContext,
	type OrgMember,
	requireOrgPermissionAccess,
} from "../../orpc/org-access";

/** `API_KEY.DELETE` holders manage every org key; a member only their own, while they may still create keys. */
export function canManageOrgApiKey(
	member: Pick<OrgMember, "userId" | "role">,
	key: { userId: string },
): boolean {
	if (memberHasOrgPermission(member, PERMISSIONS.API_KEY.DELETE)) return true;
	return (
		key.userId === member.userId &&
		memberHasOrgPermission(member, PERMISSIONS.API_KEY.CREATE)
	);
}

export async function requireOrgApiKeyManageAccess(
	key: { organizationId: string; userId: string },
	userId: string,
	access: OrgAccessContext,
): Promise<void> {
	const org = await requireOrgPermissionAccess(
		key.organizationId,
		userId,
		PERMISSIONS.API_KEY.VIEW,
		access,
	);
	const member = org.members?.find((m: OrgMember) => m.userId === userId);
	if (!member || !canManageOrgApiKey(member, key)) {
		throw new ORPCError("FORBIDDEN", { message: "Insufficient permissions" });
	}
}
