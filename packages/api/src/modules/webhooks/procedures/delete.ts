import { deleteWebhook } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited, recordAudit } from "../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../orpc/procedures";
import { webhookHost } from "../audit-fields";

const deleteWebhookSchema = z.object({
	id: z.string().min(1),
	organizationId: z.string().min(1),
});

export const deleteWebhookProcedure = authProcedure({
	org: { permission: PERMISSIONS.WEBHOOK.DELETE },
	denyImpersonation: true,
	sessionOnly: true,
})
	.use(createRateLimitMiddleware({ endpoint: "webhookMutation" }))
	.route({
		method: "DELETE",
		path: "/webhooks/{id}",
		tags: ["Webhooks"],
		summary: "Delete webhook",
		description: "Permanently deletes a webhook endpoint.",
	})
	.input(deleteWebhookSchema)
	.use(
		audited.delegated(
			"webhook.endpoint.deleted",
			"handler — host and events of the deleted endpoint",
		),
	)
	.handler(async ({ input, context }) => {
		const result = await deleteWebhook(input.id, input.organizationId);
		if (!result) {
			throw new ORPCError("NOT_FOUND", { message: "Webhook not found" });
		}
		const host = webhookHost(result.url);
		await recordAudit(context, "webhook.endpoint.deleted", {
			organizationId: input.organizationId,
			targetId: result.id,
			targetLabel: host,
			details: { host, events: result.events },
		});
		return { success: true };
	});
