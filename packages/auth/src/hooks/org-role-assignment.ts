/**
 * Better Auth's own invite, role-change, remove and cancel endpoints check a statement (`member:update`,
 * `invitation:create`, `member:delete`, `invitation:cancel`), not rank. The oRPC procedures' rules apply here:
 * `orgRoles().canAssign` / `canRemove`, never one's own role, and cancelling needs REMOVE_MEMBER.
 * Docs: organizations/rbac
 */
import { orgCan, orgRoles, PERMISSIONS } from "@fuutu/rbac";
import { APIError } from "better-auth/api";

const UPDATE_ROLE_PATH = "/organization/update-member-role";
const INVITE_PATH = "/organization/invite-member";
const REMOVE_PATH = "/organization/remove-member";
const CANCEL_INVITATION_PATH = "/organization/cancel-invitation";

type Session = {
	user: { id: string };
	session: { activeOrganizationId?: string | null };
} | null;

type Body = {
	memberId?: unknown;
	memberIdOrEmail?: unknown;
	invitationId?: unknown;
	role?: unknown;
	organizationId?: unknown;
};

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

function refuse(message: string, code = "ROLE_NOT_ASSIGNABLE"): never {
	throw new APIError("FORBIDDEN", { message, code });
}

export async function assertRoleAssignmentAllowed(input: {
	path: string;
	body: unknown;
	getSession: () => Promise<Session>;
	roleOf: (organizationId: string, userId: string) => Promise<string | null>;
	findMember: (memberId: string) => Promise<MemberRow | null>;
	findMemberByEmail: (
		organizationId: string,
		email: string,
	) => Promise<MemberRow | null>;
	invitationOrgId: (invitationId: string) => Promise<string | null>;
}): Promise<void> {
	if (
		input.path !== UPDATE_ROLE_PATH &&
		input.path !== INVITE_PATH &&
		input.path !== REMOVE_PATH &&
		input.path !== CANCEL_INVITATION_PATH
	) {
		return;
	}
	const session = await input.getSession();
	if (!session) return;
	const body = (input.body ?? {}) as Body;
	const invitationId = text(body.invitationId);
	const organizationId =
		input.path === CANCEL_INVITATION_PATH
			? invitationId && (await input.invitationOrgId(invitationId))
			: (text(body.organizationId) ?? session.session.activeOrganizationId);
	if (!organizationId) return;
	// Non-members are refused by Better Auth itself.
	const actorRole = await input.roleOf(organizationId, session.user.id);
	if (!actorRole) return;

	if (input.path === CANCEL_INVITATION_PATH) {
		if (!orgCan(actorRole, PERMISSIONS.REMOVE_MEMBER)) {
			refuse("Cannot cancel invitations", "INSUFFICIENT_PERMISSIONS");
		}
		return;
	}
	if (input.path === REMOVE_PATH) {
		const idOrEmail = text(body.memberIdOrEmail);
		// Same lookup as Better Auth: an `@` means an email within the org.
		const target = !idOrEmail
			? null
			: idOrEmail.includes("@")
				? await input.findMemberByEmail(organizationId, idOrEmail)
				: await input.findMember(idOrEmail);
		if (!target || target.organizationId !== organizationId) return;
		if (
			!orgCan(actorRole, PERMISSIONS.REMOVE_MEMBER) ||
			!orgRoles().canRemove(actorRole, target.role)
		) {
			refuse("Cannot remove this member", "INSUFFICIENT_PERMISSIONS");
		}
		return;
	}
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
