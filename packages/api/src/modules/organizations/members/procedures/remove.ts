import { auth } from "@fuutu/auth";
import { createLogger } from "@fuutu/logs";
import { hasRoleAtLeast, orgRoles, PERMISSIONS, toOrgRole } from "@fuutu/rbac";
import { dispatchEvent } from "@fuutu/webhooks";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited } from "../../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../../orpc/procedures";
import { findOrgMember } from "../find-member";

const log = createLogger({ scope: "api:organizations" });

const removeMemberSchema = z.object({
	organizationId: z.string().min(1),
	memberIdOrEmail: z.string().min(1),
});

export const removeMember = authProcedure({
	org: { permission: PERMISSIONS.REMOVE_MEMBER },
	denyImpersonation: true,
	sessionOnly: true,
})
	.use(createRateLimitMiddleware({ endpoint: "organizationMember" }))
	.route({
		method: "DELETE",
		path: "/organizations/{organizationId}/members/{memberIdOrEmail}",
		tags: ["Organizations"],
		summary: "Remove member",
		description:
			"Removes a member from the organization. Admin role required. Cannot remove the owner.",
	})
	.input(removeMemberSchema)
	.use(
		audited.delegated("org.member.removed", "organizationHooks (@fuutu/auth)"),
	)
	.handler(async ({ input, context }) => {
		// context.org and context.orgRole are set by authorize middleware
		// (org option is not optional, so both are guaranteed defined)
		const actorRole = context.orgRole ?? "member";
		const target = await findOrgMember(
			input.organizationId,
			context.org?.members,
			input.memberIdOrEmail,
		);
		const targetRole = toOrgRole(target.role);
		if (targetRole === "owner") {
			throw new ORPCError("FORBIDDEN", { message: "Cannot remove owner" });
		}
		// Below owner, an actor also never removes a member whose app role
		// (app-org-roles.ts) holds a grant it lacks itself.
		if (
			!hasRoleAtLeast(actorRole, "owner") &&
			(hasRoleAtLeast(targetRole, actorRole) ||
				!orgRoles().covers(context.membership?.role ?? "member", target.role))
		) {
			throw new ORPCError("FORBIDDEN", {
				message: "Cannot remove member with equal or higher role",
			});
		}
		await auth.api.removeMember({
			body: {
				memberIdOrEmail: input.memberIdOrEmail,
				organizationId: input.organizationId,
			},
			headers: context.headers,
		});
		try {
			await dispatchEvent({
				event: "member.removed",
				organizationId: input.organizationId,
				userId: context.user.id,
				payload: {
					organizationId: input.organizationId,
					memberIdOrEmail: input.memberIdOrEmail,
				},
			});
		} catch (err) {
			log.warn("webhook dispatch failed", { err });
		}
		return { success: true };
	});
