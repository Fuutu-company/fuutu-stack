import { getOrganizationWithMembers, listCreditMemberUsage } from "@fuutu/db";
import { paymentsConfig } from "@fuutu/payments/config";
import {
	hasOrgPermission,
	ORG_POLICY,
	OrgAccessControl,
	PERMISSIONS,
} from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { authProcedure } from "../../../orpc/procedures";
import { loadOrgMeterAllocation } from "../member-allocation";
import { canChangeMemberAllowance } from "../member-rank";
import { seesOrgCreditPool } from "../pool-visibility";

const orgAC = new OrgAccessControl(ORG_POLICY);

const membersSchema = z.object({
	organizationId: z.string().min(1),
	meterKey: z.string().min(1).max(100),
});

/**
 * Credit usage per member of an organization meter for the current period.
 * Visibility (`paymentsConfig.memberUsageVisibility`): "orgAdmins" — members
 * with `CREDIT.UPDATE` see everyone, others themselves; "self" — everyone
 * themselves; "off" — NOT_FOUND. Counts only, never prompts or content.
 */
export const getMemberUsage = authProcedure({
	org: { permission: PERMISSIONS.CREDIT.VIEW },
})
	.route({
		method: "GET",
		path: "/credits/members",
		tags: ["Credits"],
		summary: "Credit usage per member",
		description:
			"Returns an organization meter's allocation (pool or per member), the current period and each member's usage, share and cap. Org admins see every member, others only themselves.",
	})
	.input(membersSchema)
	.handler(async ({ input, context }) => {
		const visibility = paymentsConfig.memberUsageVisibility;
		if (visibility === "off") {
			throw new ORPCError("NOT_FOUND", { message: "Not found" });
		}
		const canManage = hasOrgPermission(
			orgAC,
			context.orgRole,
			PERMISSIONS.CREDIT.UPDATE,
		);
		const seeAll = visibility === "orgAdmins" && canManage;
		const allocation = await loadOrgMeterAllocation(
			input.organizationId,
			input.meterKey,
		);
		const [org, rows] = await Promise.all([
			getOrganizationWithMembers(input.organizationId),
			listCreditMemberUsage(input),
		]);
		const periodEnd = allocation.periodEnd?.getTime() ?? null;
		const byUser = new Map(rows.map((row) => [row.userId, row]));
		const members = (org?.members ?? [])
			.filter((m) => seeAll || m.userId === context.user.id)
			.map((m) => {
				const row = byUser.get(m.userId);
				const current = row && row.periodEnd.getTime() === periodEnd;
				return {
					userId: m.userId,
					role: m.role,
					email: m.user.email,
					consumed: current ? row.consumed : 0,
					included:
						allocation.config.allocation === "perMember"
							? allocation.defaultIncluded + (current ? row.extra : 0)
							: null,
					cap: row?.cap ?? null,
					/** Whether the caller may cap or give more to this member. */
					editable:
						canManage &&
						canChangeMemberAllowance(
							{ userId: context.user.id, role: context.orgRole },
							m,
						),
				};
			});
		return {
			meterKey: input.meterKey,
			allocation: allocation.config.allocation,
			beyondIncluded: allocation.config.beyondIncluded,
			memberCaps: allocation.config.memberCaps,
			unlimited: allocation.unlimited,
			periodEnd: allocation.periodEnd?.toISOString() ?? null,
			// The org pool only for those who may see it (memberSeesPoolRemaining).
			pool: seesOrgCreditPool((permission) =>
				hasOrgPermission(orgAC, context.orgRole, permission),
			)
				? allocation.pool
				: null,
			canManage,
			members,
		};
	});
