import {
	assignManualPlan,
	describeManualPlanChange,
	type PlanId,
} from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../../orpc/procedures";
import { runAuditedAdminAction } from "../../audit";
import { reasonSchema } from "../../shared";
import { noticeOwner } from "../notify";
import {
	assertNotOwnBilling,
	auditTarget,
	customerNoteSchema,
	endsAtSchema,
	loadTarget,
	ownerSchema,
	toAdminPlan,
	withManualBillingErrors,
} from "../shared";

const assignInput = z.intersection(
	ownerSchema,
	z.object({
		planId: z.string().min(1).max(64),
		endsAt: endsAtSchema,
		reason: reasonSchema,
		customerNote: customerNoteSchema.optional(),
	}),
);

export const assignManualPlanProcedure = systemAdminProcedure(
	PERMISSIONS.ADMIN_BILLING.CREATE,
)
	.use(createRateLimitMiddleware({ endpoint: "adminMutation" }))
	.route({
		method: "POST",
		path: "/admin/billing/manual-plans",
		tags: ["Admin"],
		summary: "Assign a plan by hand",
		description:
			"Assigns a plan to a user or an organization without a payment provider — unlimited (`endsAt: null`) or until a date. It merges with the owner's other plans (most generous value wins). Audited with a reason; the owner is notified in-app. Manual billing must be on. System admin only.",
	})
	.input(assignInput)
	.handler(async ({ input, context }) => {
		const owner = await loadTarget(input);
		await assertNotOwnBilling(context.user.id, owner);
		const { plan } = await withManualBillingErrors(() =>
			runAuditedAdminAction(
				context,
				{
					action: "admin.billing.plan_assign",
					...auditTarget(owner),
					reason: input.reason,
					billing: describeManualPlanChange({
						kind: "assign",
						purchaseId: null,
						before: null,
						after: { planId: input.planId as PlanId, endsAt: input.endsAt },
						customerNoteChanged: Boolean(input.customerNote),
					}),
				},
				() =>
					assignManualPlan({
						owner,
						planId: input.planId,
						endsAt: input.endsAt,
						assignedById: context.user.id,
						reason: input.reason,
						customerNote: input.customerNote ?? null,
					}),
			),
		);
		await noticeOwner(owner, {
			kind: "planAssigned",
			planId: input.planId,
			endsAt: input.endsAt,
		});
		return { plan: toAdminPlan(plan) };
	});
