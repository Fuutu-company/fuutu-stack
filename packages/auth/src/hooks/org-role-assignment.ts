/**
 * Better Auth's own invite and role-change endpoints check a statement (`member:update`, `invitation:create`),
 * not rank. The same rule as the oRPC procedures applies here: `orgRoles().canAssign`, never one's own role.
 * Docs: organizations/rbac
 */
import { orgRoles } from "@fuutu/rbac";
import { APIError } from "better-auth/api";

const UPDATE_ROLE_PATH = "/organization/update-member-role";
const INVITE_PATH = "/organization/invite-member";

type Session = {
	user: { id: string };
	session: { activeOrganizationId?: string | null };
} | null;

type Body = { memberId?: unknown; role?: unknown; organizationId?: unknown };

type MemberRow = { userId: string; role: string; organizationId: string };

const text = (value: unknown) =>
	typeof value === "string" && value.length > 0 ? value : null;

// A role list (array or comma-joined) is never a single assignable role name.
const roleName = (value: unknown) =>
	Array.isArray(value)
		? value.length === 1
			? text(value[0])
			: null
		: text(value);

function refuse(message: string): never {
	throw new APIError("FORBIDDEN", { message, code: "ROLE_NOT_ASSIGNABLE" });
}

export async function assertRoleAssignmentAllowed(input: {
	path: string;
	body: unknown;
	getSession: () => Promise<Session>;
	roleOf: (organizationId: string, userId: string) => Promise<string | null>;
	findMember: (memberId: string) => Promise<MemberRow | null>;
}): Promise<void> {
	if (input.path !== UPDATE_ROLE_PATH && input.path !== INVITE_PATH) return;
	const session = await input.getSession();
	if (!session) return;
	const body = (input.body ?? {}) as Body;
	const organizationId =
		text(body.organizationId) ?? session.session.activeOrganizationId;
	if (!organizationId) return;
	// Non-members are refused by Better Auth itself.
	const actorRole = await input.roleOf(organizationId, session.user.id);
	if (!actorRole) return;
	const next = roleName(body.role);
	if (!next) refuse("Cannot assign that role");

	if (input.path === INVITE_PATH) {
		if (!orgRoles().canAssign(actorRole, null, next)) {
			refuse("Cannot invite a member with a higher role than your own");
		}
		return;
	}
	const memberId = text(body.memberId);
	const target = memberId ? await input.findMember(memberId) : null;
	if (!target || target.organizationId !== organizationId) return;
	if (target.userId === session.user.id) refuse("Cannot change your own role");
	if (!orgRoles().canAssign(actorRole, target.role, next)) {
		refuse("Cannot change this member to that role");
	}
}
