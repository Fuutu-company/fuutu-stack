import { countWebhooks, createWebhookWithinLimit } from "@fuutu/db";
import { FEATURE_CATALOG } from "@fuutu/payments/config";
import { PERMISSIONS } from "@fuutu/rbac";
import { validateWebhookUrl } from "@fuutu/webhooks";
import { WEBHOOK_EVENTS } from "@fuutu/webhooks/events";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited } from "../../../orpc/middleware/audit";
import { entitledLimit } from "../../../orpc/middleware/authorize";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../orpc/procedures";
import { webhookHost } from "../audit-fields";

const createWebhookSchema = z.object({
	organizationId: z.string().min(1),
	url: z.url(),
	events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
});

export const createWebhookProcedure = authProcedure({
	org: { permission: PERMISSIONS.WEBHOOK.CREATE },
	plan: FEATURE_CATALOG.api.webhooks.tier,
	limit: {
		key: "webhooks",
		count: async (ctx) => countWebhooks(ctx.org?.id ?? ""),
	},
	denyImpersonation: true,
	sessionOnly: true,
})
	.use(createRateLimitMiddleware({ endpoint: "webhookMutation" }))
	.route({
		method: "POST",
		path: "/webhooks",
		tags: ["Webhooks"],
		summary: "Create webhook",
		description:
			"Creates a new webhook endpoint. The signing secret is returned only once. Requires a plan that includes webhooks.",
	})
	.input(createWebhookSchema)
	.use(
		audited<z.infer<typeof createWebhookSchema>, { id: string }>(
			"webhook.endpoint.created",
			{
				target: ({ input, result }) => ({
					id: result.id,
					label: webhookHost(input.url),
				}),
				details: ({ input }) => ({
					host: webhookHost(input.url),
					events: input.events,
				}),
			},
		),
	)
	.handler(async ({ input, context }) => {
		const validation = await validateWebhookUrl(input.url);
		if (!validation.valid) {
			throw new ORPCError("BAD_REQUEST", { message: "Invalid webhook URL" });
		}
		// Race-safe re-check: the `limit` option above is a friendly
		// pre-flight — count+insert run in a Serializable transaction.
		const limitValue = entitledLimit(context, "webhooks");
		const max =
			limitValue === false ? 0 : limitValue === "unlimited" ? null : limitValue;
		const result = await createWebhookWithinLimit({
			organizationId: input.organizationId,
			url: input.url,
			events: input.events,
			max,
		});
		if (!result) {
			throw new ORPCError("FORBIDDEN", { message: "Limit exceeded" });
		}
		return result;
	});
