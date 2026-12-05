import { adminGetOrganizationDetail } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { ensurePlanCredits, getOrgEntitlement } from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../../orpc/procedures";
import { organizationIdSchema, toAdminPurchase } from "../shared";

const log = createLogger({ scope: "api:admin" });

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
		// Plan credits are granted lazily (manual, lifetime and free plans
		// have no webhook): grant a due period first, as the customer's own
		// balance read does — else the table shows the plan held before.
		// Its merged plans also say which meters are unlimited: a row granted
		// before (the free plan's documents) is no cap once a plan lifts it.
		let unlimitedMeters: string[] = [];
		try {
			({ unlimitedMeters } = await ensurePlanCredits({
				organizationId: input.organizationId,
			}));
		} catch (err) {
			log.warn("plan credits not granted before the admin read", { err });
		}
		const org = await adminGetOrganizationDetail(input.organizationId);
		if (!org) {
			throw new ORPCError("NOT_FOUND", { message: "Organization not found" });
		}
		const entitlement = await getOrgEntitlement(org.id);
		const now = new Date();
		return {
			...org,
			purchases: org.purchases.map((p) => toAdminPurchase(p, now)),
			creditBalances: org.creditBalances.map((c) => ({
				...c,
				unlimited: unlimitedMeters.includes(c.meterKey),
			})),
			plan: {
				planId: entitlement.planId,
				hasManual: entitlement.hasManual === true,
			},
		};
	});
