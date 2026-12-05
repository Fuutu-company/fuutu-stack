import { deleteNotification } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { permissionProcedure } from "../../../orpc/procedures";

const dismissSchema = z.object({
	id: z.string().min(1),
});

/**
 * Dismiss = remove the notification from the owner's inbox. It is the
 * owner's own inbox state, so it shares `NOTIFICATION.UPDATE` with
 * mark read/unread.
 */
export const dismissNotificationProcedure = permissionProcedure(
	PERMISSIONS.NOTIFICATION.UPDATE,
)
	.use(createRateLimitMiddleware({ endpoint: "notificationMutation" }))
	.route({
		method: "DELETE",
		path: "/notifications/{id}",
		tags: ["Notifications"],
		summary: "Dismiss notification",
		description:
			"Deletes a single notification from the inbox. Only the owner can dismiss it.",
	})
	.input(dismissSchema)
	.handler(async ({ input, context }) => {
		const deleted = await deleteNotification(input.id, context.user.id);
		if (!deleted) {
			throw new ORPCError("NOT_FOUND", { message: "Notification not found" });
		}
		return { success: true };
	});
