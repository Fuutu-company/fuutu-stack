import { hasRoleAtLeast, toOrgRole } from "@fuutu/rbac";

/** Never themselves; only owners act on members at or above their own role (as in `members.updateRole`). */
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
