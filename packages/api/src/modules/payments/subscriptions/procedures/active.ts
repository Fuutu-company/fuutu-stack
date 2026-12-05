import { getProviderPlanSubscription } from "@fuutu/payments";
import { getPlanForProductId } from "@fuutu/payments/config.server";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { requireOrgPermissionAccess } from "../../../../orpc/org-access";
import { protectedProcedure } from "../../../../orpc/procedures";
import { toSubscriptionView } from "../subscription-view";

const activeSubscriptionSchema = z.object({
	organizationId: z.string().min(1).optional(),
});

export const getActiveSubscription = protectedProcedure
	.route({
		method: "GET",
		path: "/payments/subscription/active",
		tags: ["Payments"],
		summary: "Get active subscription",
		description:
			"Returns the active subscription for the user or organization, or null — with its plan and billing interval resolved on the server (`planId`/`interval`, null when the product maps to no plan).",
	})
	.input(activeSubscriptionSchema)
	.handler(async ({ input, context }) => {
		if (input.organizationId) {
			await requireOrgPermissionAccess(
				input.organizationId,
				context.user.id,
				PERMISSIONS.PAYMENT.VIEW,
				context,
			);
		}
		// The plan subscription the customer manages at the provider — never
		// an add-on (`Plan.addonOf`) or a plan support assigned by hand.
		const subscription = await getProviderPlanSubscription(
			input.organizationId
				? { organizationId: input.organizationId }
				: { userId: context.user.id },
		);
		if (!subscription) return subscription;
		// Resolved here: a client matching price IDs misses no-trial products.
		const plan = getPlanForProductId(
			subscription.productId ?? subscription.priceId,
		);
		return {
			...toSubscriptionView(subscription),
			planId: plan?.planId ?? null,
			interval: plan?.interval ?? null,
		};
	});
