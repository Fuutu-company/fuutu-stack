import { listAuditLogsPage } from "@fuutu/db";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { protectedProcedure } from "../../../orpc/procedures";
import { auditLogQueryInput, toAuditLogView } from "../shared";

/** The categories of a user's own security trail. */
const SECURITY_CATEGORIES = ["auth", "security", "apiKeys"] as const;

export const listMySecurityActivityProcedure = protectedProcedure
	.use(createRateLimitMiddleware({ endpoint: "auditRead" }))
	.route({
		method: "GET",
		path: "/activity/security",
		tags: ["Activity"],
		summary: "My security activity",
		description:
			"The signed-in user's own sign-ins, sign-outs, password, 2FA, passkey, session and API-key events, newest first. Page with `cursor`. Never rows only system admins see, nor what support did while impersonating.",
	})
	.input(auditLogQueryInput.pick({ cursor: true, take: true, outcome: true }))
	.handler(async ({ input, context }) => {
		const page = await listAuditLogsPage({
			userId: context.user.id,
			categories: [...SECURITY_CATEGORIES],
			scopes: ["user", "org", null],
			outcome: input.outcome,
			withoutImpersonation: true,
			cursor: input.cursor,
			take: input.take,
		});
		return {
			// The user's own requests — their IP and device are theirs to see.
			// Only the user's own account is named — never another account
			// a row points at.
			items: page.items.map((row) =>
				toAuditLogView(
					{
						...row,
						targetUser:
							row.targetUser?.id === context.user.id ? row.targetUser : null,
					},
					{ showIp: true, showUserAgent: true },
				),
			),
			nextCursor: page.nextCursor,
		};
	});
