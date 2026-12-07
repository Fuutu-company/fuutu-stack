/**
 * Better Auth's member reads check membership only. The member list and other members' roles are
 * org settings (members section), so a caller without `ORG_SETTINGS.MEMBERS` is refused; invitee emails
 * need `INVITE_MEMBER`, as in `invitations.list`.
 * Docs: organizations/rbac
 */
import { orgCan, PERMISSIONS } from "@fuutu/rbac";
import { APIError } from "better-auth/api";

const LIST_MEMBERS_PATH = "/organization/list-members";
const MEMBER_ROLE_PATH = "/organization/get-active-member-role";
const LIST_INVITATIONS_PATH = "/organization/list-invitations";

type Session = {
	user: { id: string };
	session: { activeOrganizationId?: string | null };
} | null;

type Query = {
	userId?: unknown;
	organizationId?: unknown;
	organizationSlug?: unknown;
};

const text = (value: unknown) =>
	typeof value === "string" && value.length > 0 ? value : null;

export async function assertMemberReadAllowed(input: {
	path: string;
	query: unknown;
	getSession: () => Promise<Session>;
	orgIdBySlug: (slug: string) => Promise<string | null>;
	roleOf: (organizationId: string, userId: string) => Promise<string | null>;
}): Promise<void> {
	if (
		input.path !== LIST_MEMBERS_PATH &&
		input.path !== MEMBER_ROLE_PATH &&
		input.path !== LIST_INVITATIONS_PATH
	) {
		return;
	}
	const query = (input.query ?? {}) as Query;
	const session = await input.getSession();
	if (!session) return;
	// The caller's own role stays readable.
	if (input.path === MEMBER_ROLE_PATH) {
		const userId = text(query.userId);
		if (!userId || userId === session.user.id) return;
	}
	// Same order as Better Auth: slug, then id, then the active org; list-invitations takes no slug.
	const slug =
		input.path === LIST_INVITATIONS_PATH ? null : text(query.organizationSlug);
	const organizationId = slug
		? await input.orgIdBySlug(slug)
		: (text(query.organizationId) ?? session.session.activeOrganizationId);
	// Unknown org or no membership: Better Auth answers itself.
	if (!organizationId) return;
	const role = await input.roleOf(organizationId, session.user.id);
	if (!role) return;
	const permission =
		input.path === LIST_INVITATIONS_PATH
			? PERMISSIONS.INVITE_MEMBER
			: PERMISSIONS.ORG_SETTINGS.MEMBERS;
	if (!orgCan(role, permission)) {
		throw new APIError("FORBIDDEN", {
			message: "Insufficient permissions",
			code: "INSUFFICIENT_PERMISSIONS",
		});
	}
}
