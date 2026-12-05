import { listManualPlans } from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../../orpc/procedures";
import { loadTarget, ownerSchema, toAdminPlan } from "../shared";

export const listManualPlansProcedure = systemAdminProcedure(
	PERMISSIONS.ADMIN_BILLING.VIEW,
)
	.use(createRateLimitMiddleware({ endpoint: "adminRead" }))
	.route({
		method: "GET",
		path: "/admin/billing/manual-plans",
		tags: ["Admin"],
		summary: "List manual plans",
		description:
			"Lists the plans support assigned by hand to a user or an organization (active and ended). Manual billing must be on. System admin only.",
	})
	.input(ownerSchema)
	.handler(async ({ input }) => {
		const owner = await loadTarget(input);
		const plans = await listManualPlans(owner);
		return { items: plans.map(toAdminPlan) };
	});
