import { eraseAuditPersonalData } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../orpc/procedures";
import { recordAdminAction } from "../audit";
import { adminIdSchema, reasonSchema } from "../shared";

const subjectFields = {
	email: z.string().trim().email().max(254).optional(),
	userId: adminIdSchema.optional(),
};
const namesSubject = (input: { email?: string; userId?: string }) =>
	!!(input.email || input.userId);
const subjectMessage = { message: "Name an email or a user id" };

const eraseInput = z
	.object({ ...subjectFields, reason: reasonSchema })
	.refine(namesSubject, subjectMessage);

const previewInput = z
	.object(subjectFields)
	.refine(namesSubject, subjectMessage);

/**
 * How many audit rows an erasure would change — the confirm step of the
 * admin dialog. Reads only; same permission as the erasure itself.
 */
export const previewAuditErasureProcedure = systemAdminProcedure(
	PERMISSIONS.AUDIT_LOG.DELETE,
)
	.use(createRateLimitMiddleware({ endpoint: "adminRead" }))
	.route({
		method: "GET",
		path: "/admin/audit-logs/erase/preview",
		tags: ["Admin"],
		summary: "Preview an audit-log erasure",
		description:
			"Counts the audit rows whose labels, details or changes hold the email and/or user id — what `erase` would change. Writes nothing. System admin only.",
	})
	.input(previewInput)
	.handler(async ({ input }) =>
		eraseAuditPersonalData(
			{ email: input.email, userId: input.userId },
			{ dryRun: true },
		),
	);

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
