import { markUnread } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { permissionProcedure } from "../../../orpc/procedures";

const markUnreadSchema = z.object({
	id: z.string().min(1),
});

export const markNotificationUnreadProcedure = permissionProcedure(
	PERMISSIONS.NOTIFICATION.UPDATE,
)
	.use(createRateLimitMiddleware({ endpoint: "notificationMutation" }))
	.route({
		method: "POST",
		path: "/notifications/{id}/unread",
		tags: ["Notifications"],
		summary: "Mark notification as unread",
		description:
			"Marks a single notification as unread again. Only the owner can mark it.",
	})
	.input(markUnreadSchema)
	.handler(async ({ input, context }) => {
		const updated = await markUnread(input.id, context.user.id);
		if (!updated) {
			throw new ORPCError("NOT_FOUND", { message: "Notification not found" });
		}
		return { success: true };
	});
