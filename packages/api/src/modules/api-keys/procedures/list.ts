import {
	countApiKeys,
	countOrgApiKeys,
	listApiKeys,
	listOrgApiKeys,
} from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";

import { z } from "zod";
import { apiConfig } from "../../../config";
import { memberHasOrgPermission } from "../../../orpc/org-access";
import { authProcedure } from "../../../orpc/procedures";
import { canManageOrgApiKey } from "../org-key-access";

const listApiKeysSchema = z.object({
	organizationId: z.string().optional(),
	page: z.coerce.number().int().min(1).default(1),
	limit: z.coerce.number().int().min(1).max(100).default(50),
	/** Only keys carrying this scope (e.g. the MCP keys of an org). */
	scope: z.enum(apiConfig.apiKeyScopes).optional(),
	/** Org keys: only the caller's own (My membership), even for admins. */
	mine: z.stringbool().optional(),
});

export const listApiKeysProcedure = authProcedure({
	systemPermission: PERMISSIONS.API_KEY.VIEW,
	org: { permission: PERMISSIONS.API_KEY.VIEW, optional: true },
})
	.route({
		method: "GET",
		path: "/api-keys",
		tags: ["API Keys"],
		summary: "List API keys",
		description:
			"Returns paginated API keys for the current user or a specific organization. In an organization, members who cannot manage its keys get only the keys they created (as does `mine`). `canRevoke` says whether the caller may revoke the key.",
	})
	.input(listApiKeysSchema)
	.handler(async ({ input, context }) => {
		const skip = (input.page - 1) * input.limit;
		if (context.org) {
			const member = context.membership;
			// Every org key only for those who manage the org's keys
			// (revoke any, or see the API keys settings section); everyone
			// else lists the keys they created.
			const seeAll =
				!input.mine &&
				!!member &&
				(memberHasOrgPermission(member, PERMISSIONS.API_KEY.DELETE) ||
					memberHasOrgPermission(member, PERMISSIONS.ORG_SETTINGS.API_KEYS));
			const own = seeAll ? {} : { userId: context.user.id };
			const [items, total] = await Promise.all([
				listOrgApiKeys(context.org.id, {
					take: input.limit,
					skip,
					...(input.scope ? { scope: input.scope } : {}),
					...own,
				}),
				countOrgApiKeys(context.org.id, {
					...(input.scope ? { scope: input.scope } : {}),
					...own,
				}),
			]);
			return {
				// What apiKeys.revoke would allow — the UI hides the action otherwise.
				items: items.map((item) => ({
					...item,
					canRevoke: member ? canManageOrgApiKey(member, item) : false,
				})),
				page: input.page,
				limit: input.limit,
				total,
				totalPages: Math.max(1, Math.ceil(total / input.limit)),
			};
		}
		const [items, total] = await Promise.all([
			listApiKeys(context.user.id, {
				take: input.limit,
				skip,
				...(input.scope ? { scope: input.scope } : {}),
			}),
			countApiKeys(context.user.id, input.scope ? { scope: input.scope } : {}),
		]);
		return {
			// The caller's own keys (org keys they created included — the
			// creator may revoke those while still a member).
			items: items.map((item) => ({ ...item, canRevoke: true })),
			page: input.page,
			limit: input.limit,
			total,
			totalPages: Math.max(1, Math.ceil(total / input.limit)),
		};
	});
