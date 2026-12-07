import {
	creditEventKind,
	isCreditDebit,
	MANUAL_GRANT_REASON,
	MANUAL_REVOKE_REASON,
} from "@fuutu/credits";
import {
	getCreditEventsForMeter,
	getCreditEventsForOrganization,
	getCreditEventsForUser,
	getCreditPackageLabels,
} from "@fuutu/db";
import { paymentsConfig } from "@fuutu/payments/config";
import { type KnownPermission, PERMISSIONS } from "@fuutu/rbac";

import { z } from "zod";
import {
	memberHasOrgPermission,
	requireOrgPermissionAccess,
} from "../../../orpc/org-access";
import { permissionProcedure } from "../../../orpc/procedures";
import { managesOrgCredits } from "../pool-visibility";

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
			"Returns the audit trail of credit events. `kind` says what each one is (`usage`, `allowance`, `topup`, `support`, `grant`, `removal`); `signedAmount` is negative for usage and removals, positive for grants (`amount` is the stored, unsigned value). `actorUserId` is set on the caller's own events, and on every event for those who may see member usage (`memberUsageVisibility`); event metadata is never returned. In an organization, a role that reads its credits without managing them gets only the events it caused.",
	})
	.input(historySchema)
	.handler(async ({ input, context }) => {
		// Other members' actors only for those who may see member usage.
		let seeAllActors = false;
		// In an org: every event only for those who manage its credits; other readers see the events they caused.
		let ownOnly: { actorUserId?: string } = {};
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
			const can = (permission: KnownPermission) =>
				!!member && memberHasOrgPermission(member, permission);
			if (!managesOrgCredits(can)) ownOnly = { actorUserId: context.user.id };
		}
		const events = input.meterKey
			? await getCreditEventsForMeter({
					userId: input.organizationId ? undefined : context.user.id,
					organizationId: input.organizationId,
					meterKey: input.meterKey,
					limit: input.limit,
					...ownOnly,
				})
			: input.organizationId
				? await getCreditEventsForOrganization(
						input.organizationId,
						input.limit,
						ownOnly,
					)
				: await getCreditEventsForUser(context.user.id, input.limit);
		// Never who granted it: admin ids stay internal.
		const manual = (reason: string) =>
			reason === MANUAL_GRANT_REASON || reason === MANUAL_REVOKE_REASON;
		const labels = new Map(
			(
				await getCreditPackageLabels(
					events
						.filter((e) => manual(e.reason) && e.packageId)
						.map((e) => e.packageId as string),
				)
			).map((pkg) => [pkg.id, pkg]),
		);
		return {
			events: events.map((event) => {
				const pkg =
					manual(event.reason) && event.packageId
						? labels.get(event.packageId)
						: undefined;
				const kind = creditEventKind(event);
				const magnitude = Math.abs(event.amount);
				return {
					id: event.id,
					meterKey: event.meterKey,
					amount: event.amount,
					kind,
					signedAmount: isCreditDebit(kind) ? -magnitude : magnitude,
					source: event.source,
					reason: event.reason,
					packageId: event.packageId,
					createdAt: event.createdAt,
					actorUserId:
						seeAllActors || event.actorUserId === context.user.id
							? event.actorUserId
							: null,
					manualGrant: manual(event.reason)
						? {
								category: pkg?.category ?? null,
								customerNote: pkg?.customerNote ?? null,
							}
						: null,
				};
			}),
		};
	});
