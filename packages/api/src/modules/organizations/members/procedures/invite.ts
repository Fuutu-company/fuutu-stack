import { auth } from "@fuutu/auth";
import { createLogger } from "@fuutu/logs";
import { orgRoles, PERMISSIONS } from "@fuutu/rbac";
import { dispatchEvent } from "@fuutu/webhooks";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited } from "../../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../../orpc/procedures";
import { toInvitationError } from "../../invitation-errors";
import { toSeatLimitError } from "../../seat-limit-error";
import { orgRoleNameSchema } from "../role-schema";

const log = createLogger({ scope: "api:organizations" });

type InvitationRole = NonNullable<
	Parameters<typeof auth.api.createInvitation>[0]
>["body"]["role"];

const inviteMemberSchema = z.object({
	organizationId: z.string().min(1),
	email: z.string().email(),
	role: orgRoleNameSchema.default("member"),
});

// No `limit` pre-flight: the seat cap is enforced by the auth
// organizationHooks against Entitlement.seatsTotal (members + pending
// invitations) and surfaced below as a typed PAYMENT_REQUIRED error.
export const inviteMember = authProcedure({
	org: { permission: PERMISSIONS.INVITE_MEMBER },
	denyImpersonation: true,
	sessionOnly: true,
})
	.use(createRateLimitMiddleware({ endpoint: "organizationMember" }))
	.route({
		method: "POST",
		path: "/organizations/{organizationId}/members/invite",
		tags: ["Organizations"],
		summary: "Invite member",
		description:
			"Sends an invitation to join the organization. Admin role required. Can only invite at or below your own role level (owner can invite owner; admin can invite admin/member).",
	})
	.input(inviteMemberSchema)
	.use(
		audited.delegated(
			"org.invitation.created",
			"organizationHooks (@fuutu/auth)",
		),
	)
	.handler(async ({ input, context }) => {
		// Raw role: app roles never hand out a grant the actor lacks.
		const actorRole = context.membership?.role ?? "member";
		if (!orgRoles().canAssign(actorRole, null, input.role)) {
			throw new ORPCError("FORBIDDEN", {
				message: "Cannot invite a member with a higher role than your own",
			});
		}
		let invitation: Awaited<ReturnType<typeof auth.api.createInvitation>>;
		try {
			invitation = await auth.api.createInvitation({
				body: {
					email: input.email,
					// Validated against kit + app role names (orgRoleNameSchema);
					// Better Auth's type only knows the kit roles.
					role: input.role as InvitationRole,
					organizationId: input.organizationId,
				},
				headers: context.headers,
			});
		} catch (e) {
			throw toSeatLimitError(e) ?? toInvitationError(e) ?? e;
		}
		try {
			await dispatchEvent({
				event: "member.invited",
				organizationId: input.organizationId,
				userId: context.user.id,
				payload: {
					organizationId: input.organizationId,
					email: input.email,
					role: input.role,
				},
			});
		} catch (err) {
			log.warn("webhook dispatch failed", { err });
		}
		return invitation;
	});
