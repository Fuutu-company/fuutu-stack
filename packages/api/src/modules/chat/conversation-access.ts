import { getConversationScope } from "@fuutu/db";
import type { KnownPermission } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import {
	type OrgAccessContext,
	requireOrgPermissionAccess,
} from "../../orpc/org-access";

/** Owning an org conversation is not enough: the caller must still be a member with `permission`. */
export async function requireConversationOrgAccess(
	conversation: { organizationId: string | null },
	userId: string,
	permission: KnownPermission,
	access: OrgAccessContext,
): Promise<void> {
	if (!conversation.organizationId) return;
	await requireOrgPermissionAccess(
		conversation.organizationId,
		userId,
		permission,
		access,
	);
}

/** NOT_FOUND if missing or foreign. */
export async function requireConversationAccess(
	conversationId: string,
	userId: string,
	permission: KnownPermission,
	access: OrgAccessContext,
): Promise<void> {
	const conversation = await getConversationScope(conversationId, userId);
	if (!conversation) {
		throw new ORPCError("NOT_FOUND", { message: "Conversation not found" });
	}
	await requireConversationOrgAccess(conversation, userId, permission, access);
}
