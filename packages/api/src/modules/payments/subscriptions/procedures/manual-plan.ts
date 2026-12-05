import { isManualBillingEnabled, listManualPlans } from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { requireOrgPermissionAccess } from "../../../../orpc/org-access";
import { protectedProcedure } from "../../../../orpc/procedures";

const manualPlanSchema = z.object({
	organizationId: z.string().min(1).optional(),
});

/**
 * The plan support assigned by hand (manual billing), as the customer
 * sees it: plan, end and the note for them — never the internal reason
 * or who assigned it. null without one or while manual billing is off.
 */
export const getManualPlan = protectedProcedure
	.route({
		method: "GET",
		path: "/payments/subscription/manual",
		tags: ["Payments"],
		summary: "Get the manually assigned plan",
		description:
			"Returns the active plan support assigned to the user or organization by hand (`endsAt` null: no end date), or null.",
	})
	.input(manualPlanSchema)
	.handler(async ({ input, context }) => {
		if (input.organizationId) {
			await requireOrgPermissionAccess(
				input.organizationId,
				context.user.id,
				PERMISSIONS.PAYMENT.VIEW,
				context,
			);
		}
		if (!isManualBillingEnabled()) return null;
		const plans = await listManualPlans(
			input.organizationId
				? { organizationId: input.organizationId }
				: { userId: context.user.id },
		);
		const active = plans.find((plan) => plan.active);
		if (!active?.planId) return null;
		return {
			planId: active.planId,
			endsAt: active.endsAt?.toISOString() ?? null,
			customerNote: active.metadata?.customerNote ?? null,
		};
	});
