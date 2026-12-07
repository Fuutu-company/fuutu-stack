import {
	countApiKeys,
	countOrgApiKeys,
	createApiKeyWithinLimit,
} from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { apiConfig } from "../../../config";
import { audited } from "../../../orpc/middleware/audit";
import { entitledLimit } from "../../../orpc/middleware/authorize";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../orpc/procedures";
import { assertFreshSession, assertVerifiedEmail } from "../credential-session";
import { assertScopesCreatable } from "../scope-feature";

const createApiKeySchema = z.object({
	name: z.string().min(1).max(100),
	organizationId: z.string().optional(),
	// Only org keys accept scopes; omitted/empty = unrestricted org credential.
	scopes: z.array(z.enum(apiConfig.apiKeyScopes)).max(10).optional(),
	expiresAt: z.coerce.date().optional(),
});

const DAY_MS = 24 * 60 * 60 * 1000;

function resolveExpiresAt(requested: Date | undefined): Date | null {
	if (requested && requested.getTime() <= Date.now()) {
		throw new ORPCError("BAD_REQUEST", {
			message: "The expiry date must be in the future",
		});
	}
	const maxDays = apiConfig.apiKeyMaxLifetimeDays;
	if (maxDays === undefined) return requested ?? null;
	const latest = new Date(Date.now() + maxDays * DAY_MS);
	if (!requested) return latest;
	if (requested > latest) {
		throw new ORPCError("BAD_REQUEST", {
			message: `API keys expire within ${maxDays} days`,
		});
	}
	return requested;
}

export const createApiKeyProcedure = authProcedure({
	systemPermission: PERMISSIONS.API_KEY.CREATE,
	denyImpersonation: true,
	sessionOnly: true,
	org: {
		permission: PERMISSIONS.API_KEY.CREATE,
		optional: true,
	},
	limit: {
		key: "apiKeys",
		// Expired keys and org keys take no slot of the personal limit.
		count: async (ctx) =>
			ctx.org
				? countOrgApiKeys(ctx.org.id, { live: true })
				: countApiKeys(ctx.user.id, { personalOnly: true, live: true }),
	},
})
	.use(createRateLimitMiddleware({ endpoint: "apiKeyMutation" }))
	.route({
		method: "POST",
		path: "/api-keys",
		tags: ["API Keys"],
		summary: "Create API key",
		description:
			"Creates a new API key. The plaintext key is returned only once.",
	})
	.input(createApiKeySchema)
	.use(
		audited<z.infer<typeof createApiKeySchema>, { id: string; prefix: string }>(
			"api_key.created",
			{
				// Never the key itself.
				target: ({ input, result }) => ({ id: result.id, label: input.name }),
				details: ({ input, result }) => ({
					name: input.name,
					prefix: result.prefix,
					scopes: input.scopes,
					expiresAt: input.expiresAt,
				}),
			},
		),
	)
	.handler(async ({ input, context }) => {
		assertVerifiedEmail(context.user);
		assertFreshSession(context.session?.session);
		if (input.scopes?.length) {
			// requireApiKey admits org keys only, so a scoped personal key would never work.
			if (!input.organizationId) {
				throw new ORPCError("BAD_REQUEST", {
					message: "Scopes are only supported on organization API keys",
				});
			}
			const needsSystemAdmin = input.scopes.some((scope) =>
				apiConfig.apiKeyAdminScopes.includes(scope),
			);
			if (needsSystemAdmin && context.systemRole !== "admin") {
				throw new ORPCError("FORBIDDEN", {
					message: "Only system admins can grant this scope",
				});
			}
		}
		await assertScopesCreatable(input.organizationId, input.scopes);
		const expiresAt = resolveExpiresAt(input.expiresAt);
		const scopes = input.scopes ? [...new Set(input.scopes)] : undefined;
		// Race-safe re-check: the `limit` option is only a pre-flight.
		const limitValue = entitledLimit(context, "apiKeys");
		// `false` (not on the plan) must not collapse to unlimited.
		const max =
			limitValue === false ? 0 : limitValue === "unlimited" ? null : limitValue;
		const result = await createApiKeyWithinLimit({
			userId: context.user.id,
			name: input.name,
			organizationId: input.organizationId ?? null,
			expiresAt,
			...(scopes ? { scopes } : {}),
			max,
		});
		if (!result) {
			throw new ORPCError("FORBIDDEN", { message: "Limit exceeded" });
		}
		return result;
	});
