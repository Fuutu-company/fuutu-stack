import { createConversation } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { requireOrgPermissionAccess } from "../../../../orpc/org-access";
import { requireOrganizationWhenForced } from "../../../../orpc/organization-required";
import { permissionProcedure } from "../../../../orpc/procedures";

const createConversationSchema = z.object({
	title: z.string().min(1).max(200).optional(),
	organizationId: z.string().optional(),
});

export const createConversationProcedure = permissionProcedure(
	PERMISSIONS.CHAT.CREATE,
)
	.use(createRateLimitMiddleware({ endpoint: "chatConversation" }))
	.route({
		method: "POST",
		path: "/chat/conversations",
		tags: ["Chat"],
		summary: "Create conversation",
		description:
			'Creates a new chat conversation, optionally scoped to an organization. Forced organizations mode: `organizationId` is required (403, `data.reason: "organization_required"`).',
	})
	.input(createConversationSchema)
	.handler(async ({ input, context }) => {
		requireOrganizationWhenForced(input.organizationId);
		if (input.organizationId) {
			await requireOrgPermissionAccess(
				input.organizationId,
				context.user.id,
				PERMISSIONS.CHAT.CREATE,
				context,
			);
		}
		const conversation = await createConversation(
			context.user.id,
			input.organizationId ?? null,
			input.title,
		);
		return conversation;
	});
