// Better Auth returns invitee emails to any member; only members who may invite see them.
import {
	hasOrgPermission,
	ORG_POLICY,
	OrgAccessControl,
	PERMISSIONS,
	toOrgRole,
} from "@fuutu/rbac";

const FULL_ORGANIZATION_PATH = "/organization/get-full-organization";

const orgAC = new OrgAccessControl(ORG_POLICY);

type Member = { userId?: unknown; role?: unknown };

/** The org with `invitations: []` when `userId` may not invite, else null (unchanged). */
export function hideInvitationsFromNonInviters(input: {
	path: string | undefined;
	returned: unknown;
	userId: string | undefined;
}): Record<string, unknown> | null {
	if (input.path !== FULL_ORGANIZATION_PATH) return null;
	const org = input.returned;
	if (!org || typeof org !== "object" || !("invitations" in org)) return null;
	const members =
		"members" in org && Array.isArray(org.members) ? org.members : [];
	const member = (members as Member[]).find((m) => m.userId === input.userId);
	const role = typeof member?.role === "string" ? member.role : null;
	if (
		member &&
		hasOrgPermission(orgAC, toOrgRole(role), PERMISSIONS.INVITE_MEMBER)
	) {
		return null;
	}
	return { ...org, invitations: [] };
}
