// Better Auth returns invitee emails and the member list to any member; only the permitted roles see them.
import { orgCan, PERMISSIONS } from "@fuutu/rbac";

const FULL_ORGANIZATION_PATH = "/organization/get-full-organization";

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
	if (member && orgCan(role, PERMISSIONS.INVITE_MEMBER)) {
		return null;
	}
	return { ...org, invitations: [] };
}

/** The org with only the caller's own entry unless they may open the members section, else null (unchanged). */
export function hideOtherMembersFromNonManagers(input: {
	path: string | undefined;
	returned: unknown;
	userId: string | undefined;
}): Record<string, unknown> | null {
	if (input.path !== FULL_ORGANIZATION_PATH || !input.userId) return null;
	const org = input.returned;
	if (!org || typeof org !== "object" || !("members" in org)) return null;
	if (!Array.isArray(org.members)) return null;
	const own = (org.members as Member[]).filter(
		(m) => m.userId === input.userId,
	);
	const role = typeof own[0]?.role === "string" ? own[0].role : null;
	if (own.length > 0 && orgCan(role, PERMISSIONS.ORG_SETTINGS.MEMBERS)) {
		return null;
	}
	return { ...org, members: own };
}
