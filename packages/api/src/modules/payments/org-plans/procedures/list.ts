import { auth } from "@fuutu/auth";
import { getOrgEntitlement } from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { permissionProcedure } from "../../../../orpc/procedures";

/** Plan of every org the caller belongs to, resolved like the API gates; one request for the org switcher. */
export const listOrgPlans = permissionProcedure(PERMISSIONS.ORGANIZATION.VIEW)
	.route({
		method: "GET",
		path: "/payments/org-plans",
		tags: ["Payments"],
		summary: "List organization plans",
		description:
			"Returns the resolved plan ID of every organization the current user belongs to, and whether a manually assigned plan is among its plans.",
	})
	.input(z.object({}).optional())
	.handler(async ({ context }) => {
		const orgs = await auth.api.listOrganizations({
			headers: context.headers,
		});
		const items = await Promise.all(
			orgs.map(async (org) => {
				const entitlement = await getOrgEntitlement(org.id);
				return {
					organizationId: org.id,
					planId: entitlement.planId,
					hasManual: entitlement.hasManual === true,
				};
			}),
		);
		return { items };
	});
