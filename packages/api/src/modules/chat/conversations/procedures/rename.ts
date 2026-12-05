import { updateConversationTitle } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import {
	denyImpersonation,
	permissionProcedure,
} from "../../../../orpc/procedures";
import { requireConversationAccess } from "../../conversation-access";

const renameConversationSchema = z.object({
	conversationId: z.string().min(1),
	title: z.string().trim().min(1).max(80),
});

export const renameConversationProcedure = permissionProcedure(
	PERMISSIONS.CHAT.UPDATE,
)
	.use(denyImpersonation)
	.use(createRateLimitMiddleware({ endpoint: "chatConversation" }))
	.route({
		method: "PATCH",
		path: "/chat/conversations/{conversationId}",
		tags: ["Chat"],
		summary: "Rename conversation",
		description:
			"Sets the title of a chat conversation. Only the owner can rename; an org conversation also requires current membership of the organization.",
	})
	.input(renameConversationSchema)
	.handler(async ({ input, context }) => {
		await requireConversationAccess(
			input.conversationId,
			context.user.id,
			PERMISSIONS.CHAT.UPDATE,
			context,
		);
		const updated = await updateConversationTitle(
			input.conversationId,
			context.user.id,
			input.title,
		);
		if (!updated) {
			throw new ORPCError("NOT_FOUND", { message: "Conversation not found" });
		}
		return { id: updated.id, title: updated.title };
	});
