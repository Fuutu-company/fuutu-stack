import {
	getCreditEventsForMeter,
	getCreditEventsForOrganization,
	getCreditEventsForUser,
} from "@fuutu/db";
import { paymentsConfig } from "@fuutu/payments/config";
import { PERMISSIONS } from "@fuutu/rbac";

import { z } from "zod";
import {
	memberHasOrgPermission,
	requireOrgPermissionAccess,
} from "../../../orpc/org-access";
import { permissionProcedure } from "../../../orpc/procedures";

const historySchema = z.object({
	organizationId: z.string().min(1).optional(),
	meterKey: z.string().min(1).max(100).optional(),
	limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const getHistory = permissionProcedure(PERMISSIONS.CREDIT.VIEW)
	.route({
		method: "GET",
		path: "/credits/history",
		tags: ["Credits"],
		summary: "Get credit event history",
		description:
			"Returns the audit trail of credit consumption events. `actorUserId` is set on the caller's own events, and on every event for those who may see member usage (`memberUsageVisibility`); event metadata is never returned.",
	})
	.input(historySchema)
	.handler(async ({ input, context }) => {
		// Who caused each event: the caller's own events always; other
		// members' only for those who may see member usage
		// (`memberUsageVisibility`: org admins under "orgAdmins").
		let seeAllActors = false;
		if (input.organizationId) {
			const org = await requireOrgPermissionAccess(
				input.organizationId,
				context.user.id,
				PERMISSIONS.CREDIT.VIEW,
				context,
			);
			const member = org.members?.find((m) => m.userId === context.user.id);
			seeAllActors =
				paymentsConfig.memberUsageVisibility === "orgAdmins" &&
				!!member &&
				memberHasOrgPermission(member, PERMISSIONS.CREDIT.UPDATE);
		}
		const events = input.meterKey
			? await getCreditEventsForMeter({
					userId: input.organizationId ? undefined : context.user.id,
					organizationId: input.organizationId,
					meterKey: input.meterKey,
					limit: input.limit,
				})
			: input.organizationId
				? await getCreditEventsForOrganization(
						input.organizationId,
						input.limit,
					)
				: await getCreditEventsForUser(context.user.id, input.limit);
		return {
			events: events.map((event) => ({
				id: event.id,
				meterKey: event.meterKey,
				amount: event.amount,
				source: event.source,
				reason: event.reason,
				packageId: event.packageId,
				createdAt: event.createdAt,
				actorUserId:
					seeAllActors || event.actorUserId === context.user.id
						? event.actorUserId
						: null,
			})),
		};
	});
