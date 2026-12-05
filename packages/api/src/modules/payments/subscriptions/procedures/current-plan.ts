import { getOrgEntitlement, getUserEntitlement } from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { requireOrgPermissionAccess } from "../../../../orpc/org-access";
import { protectedProcedure } from "../../../../orpc/procedures";

const currentPlanSchema = z.object({
	organizationId: z.string().min(1).optional(),
});

/**
 * The plan the billing page shows as current: the entitlement's display
 * plan over every plan the owner holds (provider subscription, a plan
 * support assigned by hand, a lifetime plan, the free baseline) — the
 * same resolution the API's gates use. `active` stays the provider
 * subscription the customer manages.
 */
export const getCurrentPlan = protectedProcedure
	.route({
		method: "GET",
		path: "/payments/subscription/plan",
		tags: ["Payments"],
		summary: "Get the current plan",
		description:
			"Returns the plan the user or organization is on right now, resolved over every plan it holds (provider, manually assigned, lifetime, free), and whether a manually assigned plan is among them.",
	})
	.input(currentPlanSchema)
	.handler(async ({ input, context }) => {
		if (input.organizationId) {
			await requireOrgPermissionAccess(
				input.organizationId,
				context.user.id,
				PERMISSIONS.PAYMENT.VIEW,
				context,
			);
		}
		const entitlement = input.organizationId
			? await getOrgEntitlement(input.organizationId)
			: await getUserEntitlement(context.user.id);
		return {
			planId: entitlement.planId,
			hasManual: entitlement.hasManual === true,
		};
	});
