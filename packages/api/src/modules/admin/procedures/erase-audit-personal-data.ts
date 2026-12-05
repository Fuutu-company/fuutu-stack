import { eraseAuditPersonalData } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../orpc/procedures";
import { recordAdminAction } from "../audit";
import { adminIdSchema, reasonSchema } from "../shared";

const eraseInput = z
	.object({
		email: z.string().trim().email().max(254).optional(),
		userId: adminIdSchema.optional(),
		reason: reasonSchema,
	})
	.refine((input) => input.email || input.userId, {
		message: "Name an email or a user id",
	});

/**
 * An erasure request: removes one person's email and/or account id from
 * every audit row's label, details and changes. Recorded as
 * `admin.audit.erase` with the reason and the row count — never the
 * erased value.
 */
export const eraseAuditPersonalDataProcedure = systemAdminProcedure(
	PERMISSIONS.AUDIT_LOG.DELETE,
)
	.use(createRateLimitMiddleware({ endpoint: "adminMutation" }))
	.route({
		method: "POST",
		path: "/admin/audit-logs/erase",
		tags: ["Admin"],
		summary: "Erase personal data from audit logs",
		description:
			"Removes an email and/or user id from the labels, details and changes of every audit row (an erasure request). The row and what happened stay. Recorded without the erased value. System admin only.",
	})
	.input(eraseInput)
	.handler(async ({ input, context }) => {
		const { rows } = await eraseAuditPersonalData({
			email: input.email,
			userId: input.userId,
		});
		await recordAdminAction(context, {
			action: "admin.audit.erase",
			reason: input.reason,
			rows,
		});
		return { rows };
	});
