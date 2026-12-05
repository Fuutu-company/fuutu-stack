import { hasRoleAtLeast, toOrgRole } from "@fuutu/rbac";

/**
 * Whether an org admin may cap or give more to a member: never themselves,
 * and only owners act on members at or above their own role (the rule of
 * members.updateRole). `credits.updateMember` enforces it; `credits.members`
 * reports it per member so the UI offers only allowed edits.
 */
export function canChangeMemberAllowance(
	actor: { userId: string; role: string | null | undefined },
	target: { userId: string; role: string | null | undefined },
): boolean {
	if (actor.userId === target.userId) return false;
	const actorRole = toOrgRole(actor.role ?? "member");
	return (
		actorRole === "owner" || !hasRoleAtLeast(toOrgRole(target.role), actorRole)
	);
}
