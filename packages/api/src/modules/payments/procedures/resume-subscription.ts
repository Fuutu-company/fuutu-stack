import { planIdOfPurchase, resolvePaymentProvider } from "@fuutu/payments";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited, recordAudit } from "../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import {
	denyImpersonation,
	protectedProcedure,
	sessionOnly,
} from "../../../orpc/procedures";
import { throwIfPaymentsDisabled } from "../shared";
import {
	assertPaymentsEnabled,
	requireSubscriptionAccess,
} from "./subscription-access";

const resumeSubscriptionSchema = z.object({
	subscriptionId: z.string().min(1).max(200),
});

export const resumeSubscription = protectedProcedure
	.use(denyImpersonation)
	.use(sessionOnly)
	.use(createRateLimitMiddleware({ endpoint: "paymentsMutation" }))
	.route({
		method: "POST",
		path: "/payments/subscription/resume",
		tags: ["Payments"],
		summary: "Resume subscription",
		description:
			"Undoes a cancellation scheduled for the end of the period (`cancel` with `atPeriodEnd`).",
	})
	.input(resumeSubscriptionSchema)
	.use(
		audited.delegated(
			"billing.subscription.resumed",
			"handler — the purchase's organization",
		),
	)
	.handler(async ({ input, context }) => {
		assertPaymentsEnabled();
		try {
			const provider = resolvePaymentProvider();
			const purchase = await requireSubscriptionAccess(
				provider,
				input.subscriptionId,
				context.user.id,
				context,
			);
			// Only a cancel scheduled for the period end is resumable here —
			// never a pause or a dunning state the merchant controls.
			if (purchase.status !== "SCHEDULED_CANCEL") {
				throw new ORPCError("PRECONDITION_FAILED", {
					message: "Only a scheduled cancellation can be resumed",
				});
			}
			if (!provider.resumeSubscription) {
				throw new ORPCError("NOT_IMPLEMENTED", {
					message: "Resuming a subscription is not supported by this provider",
				});
			}
			await provider.resumeSubscription(input.subscriptionId);
			await recordAudit(context, "billing.subscription.resumed", {
				organizationId: purchase.organizationId ?? null,
				targetId: input.subscriptionId,
				details: {
					planId: planIdOfPurchase(purchase),
					provider: provider.id,
				},
			});
			return { success: true };
		} catch (err) {
			throwIfPaymentsDisabled(err);
		}
	});
