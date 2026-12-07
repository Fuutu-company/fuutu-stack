import { updateWebhook } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { validateWebhookUrl } from "@fuutu/webhooks";
import { WEBHOOK_EVENTS } from "@fuutu/webhooks/events";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited, recordAudit } from "../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../orpc/procedures";
import { webhookHost } from "../audit-fields";

const updateWebhookSchema = z.object({
	id: z.string().min(1),
	organizationId: z.string().min(1),
	url: z.url().optional(),
	events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
	isActive: z.boolean().optional(),
});

export const updateWebhookProcedure = authProcedure({
	org: { permission: PERMISSIONS.WEBHOOK.UPDATE },
	denyImpersonation: true,
	sessionOnly: true,
})
	.use(createRateLimitMiddleware({ endpoint: "webhookMutation" }))
	.route({
		method: "PATCH",
		path: "/webhooks/{id}",
		tags: ["Webhooks"],
		summary: "Update webhook",
		description: "Updates a webhook endpoint's URL, events, or active status.",
	})
	.input(updateWebhookSchema)
	.use(
		audited.delegated(
			"webhook.endpoint.updated",
			"handler — before/after from the stored endpoint",
		),
	)
	.handler(async ({ input, context }) => {
		if (input.url) {
			const validation = await validateWebhookUrl(input.url);
			if (!validation.valid) {
				throw new ORPCError("BAD_REQUEST", { message: "Invalid webhook URL" });
			}
		}
		const result = await updateWebhook(input.id, input.organizationId, {
			...(input.url ? { url: input.url } : {}),
			...(input.events ? { events: input.events } : {}),
			...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
		});
		if (!result) {
			throw new ORPCError("NOT_FOUND", { message: "Webhook not found" });
		}
		const { previous, webhook } = result;
		const host = webhookHost(webhook.url);
		await recordAudit(context, "webhook.endpoint.updated", {
			organizationId: input.organizationId,
			targetId: webhook.id,
			targetLabel: host,
			details: {
				host,
				changedFields: Object.keys(input).filter(
					(key) => key !== "id" && key !== "organizationId",
				),
			},
			changes: {
				host: { from: webhookHost(previous.url), to: host },
				events: { from: previous.events, to: webhook.events },
				isActive: { from: previous.isActive, to: webhook.isActive },
			},
		});
		return { success: true };
	});
