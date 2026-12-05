import { getPlanCreditBalanceSummary } from "@fuutu/payments";
import { paymentsConfig } from "@fuutu/payments/config";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import {
	memberHasOrgPermission,
	requireOrgPermissionAccess,
} from "../../../orpc/org-access";
import { permissionProcedure } from "../../../orpc/procedures";

const balanceSchema = z.object({
	organizationId: z.string().min(1).optional(),
});

export const getBalance = permissionProcedure(PERMISSIONS.CREDIT.VIEW)
	.route({
		method: "GET",
		path: "/credits/balance",
		tags: ["Credits"],
		summary: "Get credit balances",
		description:
			"Returns all credit balances (recurring + top-ups) for the current user or organization.",
	})
	.input(balanceSchema)
	.handler(async ({ input, context }) => {
		if (input.organizationId) {
			const org = await requireOrgPermissionAccess(
				input.organizationId,
				context.user.id,
				PERMISSIONS.CREDIT.VIEW,
				context,
			);
			// The org pool for members only while
			// `paymentsConfig.memberSeesPoolRemaining` is on (default).
			const member = org.members?.find((m) => m.userId === context.user.id);
			const managesCredits =
				!!member &&
				(memberHasOrgPermission(member, PERMISSIONS.CREDIT.UPDATE) ||
					memberHasOrgPermission(member, PERMISSIONS.ORG_SETTINGS.CREDITS));
			if (!managesCredits && !paymentsConfig.memberSeesPoolRemaining) {
				return { balances: [] };
			}
		}
		// Grants a due free/lifetime plan period first, so the balance
		// matches the plan's included credits.
		const summary = await getPlanCreditBalanceSummary(
			input.organizationId
				? { organizationId: input.organizationId }
				: { userId: context.user.id },
		);
		return { balances: summary };
	});
