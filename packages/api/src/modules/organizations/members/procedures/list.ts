import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import { sortByCreatedAt } from "../../../../orpc/ordering";
import { requireOrgPermissionAccess } from "../../../../orpc/org-access";
import { permissionProcedure } from "../../../../orpc/procedures";

const listMembersSchema = z.object({
	organizationId: z.string().min(1),
	page: z.coerce.number().int().min(1).default(1),
	limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const listMembers = permissionProcedure(PERMISSIONS.ORGANIZATION.VIEW)
	.route({
		method: "GET",
		path: "/organizations/{organizationId}/members",
		tags: ["Organizations"],
		summary: "List organization members",
		description:
			"Returns paginated members of an organization. Needs the members settings section (`ORG_SETTINGS.MEMBERS`: admins, owners, custom roles granted it).",
	})
	.input(listMembersSchema)
	.handler(async ({ input, context }) => {
		const org = await requireOrgPermissionAccess(
			input.organizationId,
			context.user.id,
			// The member list is org settings (members section), not for
			// plain members.
			PERMISSIONS.ORG_SETTINGS.MEMBERS,
			context,
		);
		const members = sortByCreatedAt(org.members ?? [], "asc");
		const total = members.length;
		const skip = (input.page - 1) * input.limit;
		const items = members.slice(skip, skip + input.limit);
		return {
			items,
			page: input.page,
			limit: input.limit,
			total,
			totalPages: Math.max(1, Math.ceil(total / input.limit)),
		};
	});
