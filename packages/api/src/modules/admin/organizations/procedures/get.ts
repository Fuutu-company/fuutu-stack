import { adminGetOrganizationDetail } from "@fuutu/db";
import { getOrgEntitlement } from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../../orpc/procedures";
import {
	organizationIdSchema,
	readAdminCreditBalances,
	toAdminPurchase,
} from "../shared";

export const getOrganizationProcedure = systemAdminProcedure(
	PERMISSIONS.ADMIN_ORGANIZATION.VIEW,
)
	.use(createRateLimitMiddleware({ endpoint: "adminRead" }))
	.route({
		method: "GET",
		path: "/admin/organizations/{organizationId}",
		tags: ["Admin"],
		summary: "Get organization",
		description:
			"Members, pending invitations, purchases with their plan (a timed one past its end as `EXPIRED`), the plan the organization is on, API keys (prefix only) and credit balances of one organization (each with `unlimited` when a held plan grants that meter without a cap). System admin only — no membership needed.",
	})
	.input(z.object({ organizationId: organizationIdSchema }))
	.handler(async ({ input }) => {
		const org = await readAdminCreditBalances(
			{ organizationId: input.organizationId },
			() => adminGetOrganizationDetail(input.organizationId),
		);
		if (!org) {
			throw new ORPCError("NOT_FOUND", { message: "Organization not found" });
		}
		const entitlement = await getOrgEntitlement(org.id);
		const now = new Date();
		return {
			...org,
			purchases: org.purchases.map((p) => toAdminPurchase(p, now)),
			plan: {
				planId: entitlement.planId,
				hasManual: entitlement.hasManual === true,
			},
		};
	});
