import {
	hasSystemPermission,
	type KnownPermission,
	SYSTEM_POLICY,
	SystemAccessControl,
	type SystemRole,
} from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import {
	type OrgAccessContext,
	requireOrgPermissionAccess,
} from "../../../orpc/org-access";
import type { ChatToolContext } from "./define-chat-tool";

const systemAC = new SystemAccessControl(SYSTEM_POLICY);

/**
 * The `can` of a chat tool context — the same checks an API call makes:
 * org membership, org role and API-key org pinning in an org chat
 * (`requireOrgPermissionAccess`, re-read per check so a role change counts
 * mid-reply), the system role in a personal chat.
 */
export function createChatPermissionChecker(options: {
	userId: string;
	organizationId: string | null;
	systemRole: SystemRole;
	access: OrgAccessContext;
}): ChatToolContext["can"] {
	const { userId, organizationId, systemRole, access } = options;
	return async (permission: KnownPermission) => {
		if (!organizationId) {
			return hasSystemPermission(systemAC, systemRole, permission);
		}
		try {
			await requireOrgPermissionAccess(
				organizationId,
				userId,
				permission,
				access,
			);
			return true;
		} catch (error) {
			if (
				error instanceof ORPCError &&
				(error.code === "FORBIDDEN" || error.code === "NOT_FOUND")
			) {
				return false;
			}
			throw error;
		}
	};
}
