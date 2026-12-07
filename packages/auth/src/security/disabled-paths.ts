/** Wrapped by the oRPC `organizations.*` procedures (slug rules, limits, webhooks, role checks). */
export const ORGANIZATION_MUTATION_PATHS = [
	"/organization/create",
	"/organization/update",
	"/organization/delete",
	"/organization/invite-member",
	"/organization/update-member-role",
	"/organization/remove-member",
	"/organization/cancel-invitation",
];

/** Expose invitee emails to any member; the UI lists invitations via oRPC instead. */
export const ORGANIZATION_INVITATION_READ_PATHS = [
	"/organization/list-invitations",
];

/**
 * `/token` would mint JWTs signed with the MCP access-token key (disabled per the oauth-provider docs).
 * Admin and org mutation endpoints go through the audited oRPC procedures; `exposeAuthEndpoints` opts back in.
 */
export function composeDisabledPaths(input: {
	mcpOAuthActive: boolean;
	adminEndpointPaths: readonly string[];
	exposeAdminEndpoints: boolean;
	exposeOrganizationEndpoints: boolean;
}): string[] {
	return [
		...(input.mcpOAuthActive ? ["/token"] : []),
		...(input.exposeAdminEndpoints ? [] : input.adminEndpointPaths),
		...(input.exposeOrganizationEndpoints
			? []
			: [
					...ORGANIZATION_MUTATION_PATHS,
					...ORGANIZATION_INVITATION_READ_PATHS,
				]),
	];
}
