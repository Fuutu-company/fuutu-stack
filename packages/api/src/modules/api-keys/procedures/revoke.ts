import { getApiKey, revokeApiKey } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited, recordAudit } from "../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import {
	denyImpersonation,
	permissionProcedure,
	sessionOnly,
} from "../../../orpc/procedures";
import { recordIdSchema } from "../../../record-id";
import { apiKeyAuditFields } from "../audit-fields";
import { requireOrgApiKeyManageAccess } from "../org-key-access";

const apiKeyIdSchema = z.object({
	id: recordIdSchema,
});

export const revokeApiKeyProcedure = permissionProcedure(
	PERMISSIONS.API_KEY.DELETE,
)
	.use(denyImpersonation)
	.use(sessionOnly)
	.use(createRateLimitMiddleware({ endpoint: "apiKeyMutation" }))
	.route({
		method: "POST",
		path: "/api-keys/{id}/revoke",
		tags: ["API Keys"],
		summary: "Revoke API key",
		description:
			"Revokes an API key. Personal keys can only be revoked by the owner. Org keys: an org admin or owner may revoke any key of the organization, a member only the keys they created.",
	})
	.input(apiKeyIdSchema)
	.use(audited.delegated("api_key.revoked", "handler — the key's organization"))
	.handler(async ({ input, context }) => {
		const key = await getApiKey(input.id);
		if (!key) {
			throw new ORPCError("NOT_FOUND", { message: "API key not found" });
		}
		if (key.organizationId) {
			await requireOrgApiKeyManageAccess(
				{ organizationId: key.organizationId, userId: key.userId },
				context.user.id,
				context,
			);
			const result = await revokeApiKey(input.id, {
				organizationId: key.organizationId,
			});
			if (!result) {
				throw new ORPCError("NOT_FOUND", { message: "API key not found" });
			}
			await recordAudit(context, "api_key.revoked", {
				organizationId: key.organizationId,
				...apiKeyAuditFields(key),
			});
			return { success: true };
		}
		if (key.userId !== context.user.id) {
			throw new ORPCError("FORBIDDEN", { message: "Not the owner" });
		}
		const result = await revokeApiKey(input.id, { userId: context.user.id });
		if (!result) {
			throw new ORPCError("NOT_FOUND", { message: "API key not found" });
		}
		await recordAudit(context, "api_key.revoked", apiKeyAuditFields(key));
		return { success: true };
	});
