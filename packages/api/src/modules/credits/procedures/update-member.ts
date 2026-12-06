import { updateCreditMemberAllowance } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited } from "../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../orpc/procedures";
import { findOrgMember } from "../../organizations/members/find-member";
import { loadOrgMeterAllocation } from "../member-allocation";
import { canChangeMemberAllowance } from "../member-rank";

const MAX_CREDITS = 2_147_483_647;

const updateMemberSchema = z
	.object({
		organizationId: z.string().min(1),
		userId: z.string().min(1),
		meterKey: z.string().min(1).max(100),
		/** A member cap on the meter per period; null removes it. */
		cap: z.number().int().nonnegative().max(MAX_CREDITS).nullable().optional(),
		/** "Give more": the member's share this period (perMember; raises only). */
		included: z.number().int().nonnegative().max(MAX_CREDITS).optional(),
	})
	.refine((v) => v.cap !== undefined || v.included !== undefined, {
		message: "Set cap or included",
	});

/**
 * Org admins: cap a member on a meter (kept across periods) or give a
 * member more of a "perMember" meter for the current period. The org's
 * credits still bound the total spend.
 */
export const updateMemberAllowance = authProcedure({
	org: { permission: PERMISSIONS.CREDIT.UPDATE },
	denyImpersonation: true,
	sessionOnly: true,
})
	.use(createRateLimitMiddleware({ endpoint: "organizationMember" }))
	.route({
		method: "PUT",
		path: "/credits/members/{userId}",
		tags: ["Credits"],
		summary: "Set a member's credit cap or share",
		description:
			"Sets a member's cap on an organization meter (null removes it) or raises the member's share of a per-member meter for the current period — at most the organization's grant this period (400 `share_above_grant` with `max`). Org admin role required.",
	})
	.input(updateMemberSchema)
	.use(
		audited<z.infer<typeof updateMemberSchema>>(
			"org.credits.member_allowance_set",
			{
				target: ({ input }) => input.userId,
				details: ({ input }) => ({
					meter: input.meterKey,
					...(input.cap !== undefined && { cap: input.cap }),
					...(input.included !== undefined && { included: input.included }),
				}),
			},
		),
	)
	.handler(async ({ input, context }) => {
		const target = await findOrgMember(
			input.organizationId,
			context.org?.members,
			input.userId,
		);
		if (target.userId !== input.userId) {
			throw new ORPCError("NOT_FOUND", { message: "Member not found" });
		}
		if (
			!canChangeMemberAllowance(
				{ userId: context.user.id, role: context.orgRole },
				target,
			)
		) {
			throw new ORPCError("FORBIDDEN", {
				message: "Cannot change this member's credit allowance",
			});
		}
		const allocation = await loadOrgMeterAllocation(
			input.organizationId,
			input.meterKey,
		);
		if (input.cap !== undefined && !allocation.config.memberCaps) {
			throw new ORPCError("BAD_REQUEST", {
				message: "Member caps are off for this meter",
			});
		}
		if (
			input.included !== undefined &&
			allocation.config.allocation !== "perMember"
		) {
			throw new ORPCError("BAD_REQUEST", {
				message: "The meter is a shared pool",
			});
		}
		if (!allocation.periodEnd || allocation.unlimited) {
			throw new ORPCError("BAD_REQUEST", {
				message: "The meter has no credit period",
			});
		}
		// A share can only go up until the period ends — bound it by the
		// org's whole grant this period, so a typo cannot stick.
		const maxIncluded = allocation.pool?.granted ?? 0;
		if (input.included !== undefined && input.included > maxIncluded) {
			throw new ORPCError("BAD_REQUEST", {
				message: "The share exceeds the organization's credits this period",
				data: { reason: "share_above_grant", max: maxIncluded },
			});
		}
		const row = await updateCreditMemberAllowance({
			organizationId: input.organizationId,
			userId: input.userId,
			meterKey: input.meterKey,
			periodEnd: allocation.periodEnd,
			defaultIncluded: allocation.defaultIncluded,
			...(input.cap !== undefined && { cap: input.cap }),
			...(input.included !== undefined && { included: input.included }),
		});
		return {
			userId: row.userId,
			meterKey: row.meterKey,
			consumed: row.consumed,
			// The member's share: the live default plus the admin's extra.
			included:
				allocation.config.allocation === "perMember"
					? allocation.defaultIncluded + row.extra
					: null,
			cap: row.cap,
		};
	});
