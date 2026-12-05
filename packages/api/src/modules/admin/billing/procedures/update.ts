import {
	describeManualPlanChange,
	getManualPlan,
	type PlanId,
	updateManualPlan,
} from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../../orpc/procedures";
import { runAuditedAdminAction } from "../../audit";
import { adminIdSchema, reasonSchema } from "../../shared";
import { noticeOwner } from "../notify";
import {
	assertNotOwnBilling,
	auditTarget,
	customerNoteSchema,
	endsAtSchema,
	toAdminPlan,
	withManualBillingErrors,
} from "../shared";

const updateInput = z
	.object({
		purchaseId: adminIdSchema,
		planId: z.string().min(1).max(64).optional(),
		/** null: unlimited; omitted: keep the end */
		endsAt: endsAtSchema.optional(),
		customerNote: customerNoteSchema.nullable().optional(),
		reason: reasonSchema,
	})
	.refine(
		(v) =>
			v.planId !== undefined ||
			v.endsAt !== undefined ||
			v.customerNote !== undefined,
		{ message: "Nothing to change" },
	);

export const updateManualPlanProcedure = systemAdminProcedure(
	PERMISSIONS.ADMIN_BILLING.UPDATE,
)
	.use(createRateLimitMiddleware({ endpoint: "adminMutation" }))
	.route({
		method: "PATCH",
		path: "/admin/billing/manual-plans/{purchaseId}",
		tags: ["Admin"],
		summary: "Change a manual plan",
		description:
			"Changes an active manual plan: the plan, its end (extend, shorten, `endsAt: null` for unlimited) or the note shown to the customer. Audited with the values before and after; the owner is notified in-app. System admin only.",
	})
	.input(updateInput)
	.handler(async ({ input, context }) => {
		const current = await withManualBillingErrors(async () => {
			const plan = await getManualPlan(input.purchaseId);
			if (!plan?.active) {
				throw new ORPCError("NOT_FOUND", { message: "Manual plan not found" });
			}
			return plan;
		});
		await assertNotOwnBilling(context.user.id, current.owner);
		const after = {
			planId: (input.planId as PlanId | undefined) ?? current.planId,
			endsAt: input.endsAt === undefined ? current.endsAt : input.endsAt,
		};
		const { plan } = await withManualBillingErrors(() =>
			runAuditedAdminAction(
				context,
				{
					action: "admin.billing.plan_change",
					...auditTarget(current.owner),
					reason: input.reason,
					billing: describeManualPlanChange({
						kind: "change",
						purchaseId: current.purchaseId,
						before: { planId: current.planId, endsAt: current.endsAt },
						after,
						customerNoteChanged:
							input.customerNote !== undefined &&
							input.customerNote !== (current.metadata?.customerNote ?? null),
					}),
				},
				() =>
					updateManualPlan({
						purchaseId: input.purchaseId,
						...(input.planId !== undefined && { planId: input.planId }),
						...(input.endsAt !== undefined && { endsAt: input.endsAt }),
						...(input.customerNote !== undefined && {
							customerNote: input.customerNote,
						}),
						changedById: context.user.id,
						reason: input.reason,
					}),
			),
		);
		await noticeOwner(current.owner, {
			kind: "planChanged",
			planId: plan.planId ?? "",
			endsAt: plan.endsAt,
		});
		return { plan: toAdminPlan(plan) };
	});
