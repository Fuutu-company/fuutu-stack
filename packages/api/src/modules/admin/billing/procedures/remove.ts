import {
	describeManualPlanChange,
	getManualPlan,
	removeManualPlan,
} from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../../orpc/procedures";
import { runAuditedAdminAction } from "../../audit";
import { adminIdSchema, reasonSchema } from "../../shared";
import { noticeOwner } from "../notify";
import { auditTarget, toAdminPlan, withManualBillingErrors } from "../shared";

const removeInput = z.object({
	purchaseId: adminIdSchema,
	reason: reasonSchema,
});

export const removeManualPlanProcedure = systemAdminProcedure(
	PERMISSIONS.ADMIN_BILLING.DELETE,
)
	.use(createRateLimitMiddleware({ endpoint: "adminMutation" }))
	.route({
		method: "DELETE",
		path: "/admin/billing/manual-plans/{purchaseId}",
		tags: ["Admin"],
		summary: "End a manual plan",
		description:
			"Ends an active manual plan now. The owner keeps every other plan it holds. Audited with a reason; the owner is notified in-app. System admin only.",
	})
	.input(removeInput)
	.handler(async ({ input, context }) => {
		const current = await withManualBillingErrors(async () => {
			const plan = await getManualPlan(input.purchaseId);
			if (!plan?.active) {
				throw new ORPCError("NOT_FOUND", { message: "Manual plan not found" });
			}
			return plan;
		});
		const { plan } = await withManualBillingErrors(() =>
			runAuditedAdminAction(
				context,
				{
					action: "admin.billing.plan_remove",
					...auditTarget(current.owner),
					reason: input.reason,
					billing: describeManualPlanChange({
						kind: "remove",
						purchaseId: current.purchaseId,
						before: { planId: current.planId, endsAt: current.endsAt },
						after: null,
					}),
				},
				() =>
					removeManualPlan({
						purchaseId: input.purchaseId,
						removedById: context.user.id,
						reason: input.reason,
					}),
			),
		);
		if (current.planId) {
			await noticeOwner(current.owner, {
				kind: "planRemoved",
				planId: current.planId,
			});
		}
		return { plan: toAdminPlan(plan) };
	});
