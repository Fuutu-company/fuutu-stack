import { countConversations, listConversations } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { requireOrgPermissionAccess } from "../../../../orpc/org-access";
import { permissionProcedure } from "../../../../orpc/procedures";

const listConversationsSchema = z.object({
	organizationId: z.string().optional(),
	page: z.coerce.number().int().min(1).default(1),
	limit: z.coerce.number().int().min(1).max(100).default(50),
	/** Only conversations whose title contains this text (case-insensitive). */
	query: z.string().trim().max(100).optional(),
});

export const listConversationsProcedure = permissionProcedure(
	PERMISSIONS.CHAT.VIEW,
)
	.route({
		method: "GET",
		path: "/chat/conversations",
		tags: ["Chat"],
		summary: "List conversations",
		description:
			"Returns paginated chat conversations for the current user, optionally scoped to an organization and filtered by `query` (title contains, case-insensitive).",
	})
	.input(listConversationsSchema)
	.handler(async ({ input, context }) => {
		if (input.organizationId) {
			await requireOrgPermissionAccess(
				input.organizationId,
				context.user.id,
				PERMISSIONS.CHAT.VIEW,
				context,
			);
		}
		const skip = (input.page - 1) * input.limit;
		const query = input.query || undefined;
		const [items, total] = await Promise.all([
			listConversations(context.user.id, input.organizationId ?? null, {
				take: input.limit,
				skip,
				query,
			}),
			countConversations(context.user.id, input.organizationId ?? null, {
				query,
			}),
		]);
		return {
			items,
			page: input.page,
			limit: input.limit,
			total,
			totalPages: Math.max(1, Math.ceil(total / input.limit)),
		};
	});
