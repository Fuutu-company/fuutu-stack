import { getOrganizationQuota } from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { authProcedure } from "../../../orpc/procedures";

/**
 * The caller's organization-creation cap: owned orgs vs the personal
 * plan's `LIMITS.organizations` — the same numbers `organizations.create`
 * enforces, read ahead so the UI can show the cap before submit.
 */
export const getOrganizationCreationQuota = authProcedure({
	systemPermission: PERMISSIONS.ORGANIZATION.CREATE,
})
	.route({
		method: "GET",
		path: "/users/me/organization-quota",
		tags: ["Organizations"],
		summary: "Get organization quota",
		description:
			"Returns how many organizations the current user owns, the personal plan's cap and whether one more can be created. Joined organizations do not count.",
	})
	.input(z.object({}).optional())
	.handler(async ({ context }) => getOrganizationQuota(context.user.id));
