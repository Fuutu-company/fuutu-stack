import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import {
	memberHasOrgPermission,
	type OrgAccessContext,
	type OrgMember,
	requireOrgMemberAccess,
} from "../../orpc/org-access";

/**
 * `API_KEY.DELETE` holders manage every org key; any current member the keys they created,
 * also without key permissions, so a key never outlives its creator's say over it.
 */
export function canManageOrgApiKey(
	member: Pick<OrgMember, "userId" | "role">,
	key: { userId: string },
): boolean {
	if (memberHasOrgPermission(member, PERMISSIONS.API_KEY.DELETE)) return true;
	return key.userId === member.userId;
}

export async function requireOrgApiKeyManageAccess(
	key: { organizationId: string; userId: string },
	userId: string,
	access: OrgAccessContext,
): Promise<void> {
	const { member } = await requireOrgMemberAccess(
		key.organizationId,
		userId,
		access,
	);
	if (!canManageOrgApiKey(member, key)) {
		throw new ORPCError("FORBIDDEN", { message: "Insufficient permissions" });
	}
}
