import { CREDIT_METERS, MANUAL_GRANT_CATEGORIES } from "@fuutu/credits";
import { listManualCreditPackages } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../../orpc/procedures";
import { loadTarget, ownerParams, ownerSchema, toAdminGrant } from "../shared";

export const listCreditGrantsProcedure = systemAdminProcedure(
	PERMISSIONS.ADMIN_BILLING.VIEW,
)
	.use(createRateLimitMiddleware({ endpoint: "adminRead" }))
	.route({
		method: "GET",
		path: "/admin/billing/credit-grants",
		tags: ["Admin"],
		summary: "List manual credit grants",
		description:
			"Lists the credits support granted by hand to a user or an organization, with what is left of each, plus the meters and categories a new grant can use. Manual billing must be on. System admin only.",
	})
	.input(ownerSchema)
	.handler(async ({ input }) => {
		const owner = await loadTarget(input);
		const packages = await listManualCreditPackages(ownerParams(owner));
		return {
			items: packages.map((pkg) => toAdminGrant(pkg)),
			meterKeys: CREDIT_METERS.map((meter) => meter.key),
			categories: [...MANUAL_GRANT_CATEGORIES],
		};
	});
