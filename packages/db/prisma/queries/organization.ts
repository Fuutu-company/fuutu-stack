import { db } from "../client";
import { roleListMatches } from "./role-list";

export const getOrganizationBySlug = (slug: string) =>
	db.organization.findUnique({ where: { slug } });

export const getOrganizationById = (id: string) =>
	db.organization.findUnique({ where: { id } });

/**
 * Org + members (with member email) — used by org-access resolution for
 * API-key contexts, where Better Auth endpoints can't resolve a session
 * from `x-api-key` headers.
 */
export const getOrganizationWithMembers = (id: string) =>
	db.organization.findUnique({
		where: { id },
		include: {
			members: {
				include: { user: { select: { email: true } } },
				orderBy: [{ createdAt: "asc" }, { id: "asc" }],
			},
		},
	});

/**
 * One member of an organization, matched by member id, user id or user
 * email — a bounded lookup for member mutations (no full member list).
 */
export const findOrganizationMember = async (
	organizationId: string,
	idOrUserIdOrEmail: string,
) => {
	const row = await db.member.findFirst({
		where: {
			organizationId,
			OR: [
				{ id: idOrUserIdOrEmail },
				{ userId: idOrUserIdOrEmail },
				{ user: { email: idOrUserIdOrEmail } },
			],
		},
		select: {
			id: true,
			userId: true,
			role: true,
			user: { select: { email: true } },
		},
	});
	if (!row) return null;
	return {
		id: row.id,
		userId: row.userId,
		role: row.role,
		email: row.user.email,
	};
};

export const listOrganizationsForUser = (userId: string) =>
	db.organization.findMany({
		where: { members: { some: { userId } } },
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});

export const setOrganizationPaymentsCustomerId = (
	id: string,
	paymentsCustomerId: string,
) => db.organization.update({ where: { id }, data: { paymentsCustomerId } });

export const getInvitationOrganizationId = (invitationId: string) =>
	db.invitation.findUnique({
		where: { id: invitationId },
		select: { organizationId: true },
	});

export const findPendingInvitation = (email: string) =>
	db.invitation.findFirst({
		where: {
			email: { equals: email, mode: "insensitive" },
			status: "pending",
			expiresAt: { gt: new Date() },
		},
		select: { id: true },
	});

/**
 * Invite-bound lookup: the pending invitation must exist by id AND match
 * the signing-up email (case-insensitive) — binds `/sign-up/email` to the
 * exact invite token so an invitee's link can't be reused for another
 * address.
 */
export const findPendingInvitationById = (id: string, email: string) =>
	db.invitation.findFirst({
		where: {
			id,
			email: { equals: email, mode: "insensitive" },
			status: "pending",
			expiresAt: { gt: new Date() },
		},
		select: { id: true },
	});

export const countOrganizationMembers = (organizationId: string) =>
	db.member.count({ where: { organizationId } });

/**
 * Pending, unexpired invitations for an org — seat-limit checks count
 * these as reserved seats (same filter shape as findPendingInvitation).
 */
export const countPendingInvitations = (organizationId: string) =>
	db.invitation.count({
		where: {
			organizationId,
			status: "pending",
			expiresAt: { gt: new Date() },
		},
	});

export const isOrganizationMember = async (
	userId: string,
	organizationId: string,
): Promise<boolean> =>
	(await db.member.count({ where: { userId, organizationId } })) > 0;

/**
 * Whether `email` once accepted an invitation to the org — a member removed
 * (or gone) since. The row outlives the membership; a stranger never has
 * one. Lets the org guard tell "you lost access" from "no such org".
 */
export const hasAcceptedInvitation = async (input: {
	email: string;
	organizationId: string;
}): Promise<boolean> =>
	(await db.invitation.count({
		where: {
			organizationId: input.organizationId,
			email: { equals: input.email, mode: "insensitive" },
			status: "accepted",
		},
	})) > 0;

/**
 * Which of `userIds` are members of the org right now — one query, for
 * deciding whose IP and user agent an org's audit log may show.
 */
export const listOrganizationMemberUserIds = async (
	organizationId: string,
	userIds: readonly string[],
): Promise<Set<string>> => {
	if (userIds.length === 0) return new Set();
	const rows = await db.member.findMany({
		where: { organizationId, userId: { in: [...userIds] } },
		select: { userId: true },
	});
	return new Set(rows.map((row) => row.userId));
};

/**
 * The user's member role in an org, or `null` when they are not a member —
 * API-key verification re-checks this on every request so a removed
 * member's org keys stop working immediately.
 */
export const getOrganizationMemberRole = async (
	organizationId: string,
	userId: string,
): Promise<string | null> => {
	const member = await db.member.findFirst({
		where: { organizationId, userId },
		select: { role: true },
	});
	return member?.role ?? null;
};

export type UserMembership = {
	id: string;
	name: string;
	slug: string;
	role: string;
};

/** Every org the user belongs to, with their member role in it. */
export const listMembershipsForUser = async (
	userId: string,
): Promise<UserMembership[]> => {
	const members = await db.member.findMany({
		where: { userId },
		orderBy: [{ createdAt: "asc" }, { id: "asc" }],
		select: {
			role: true,
			organization: { select: { id: true, name: true, slug: true } },
		},
	});
	return members.map(({ role, organization }) => ({ ...organization, role }));
};

export type OrganizationCard = UserMembership & {
	logo: string | null;
	memberCount: number;
};

/**
 * The user's organizations as the personal home lists them: identity,
 * the user's role in each and how many members each has.
 */
export const listOrganizationCardsForUser = async (
	userId: string,
): Promise<OrganizationCard[]> => {
	const members = await db.member.findMany({
		where: { userId },
		orderBy: [{ createdAt: "asc" }, { id: "asc" }],
		select: {
			role: true,
			organization: {
				select: {
					id: true,
					name: true,
					slug: true,
					logo: true,
					_count: { select: { members: true } },
				},
			},
		},
	});
	return members.map(({ role, organization }) => ({
		id: organization.id,
		name: organization.name,
		slug: organization.slug,
		logo: organization.logo ?? null,
		role,
		memberCount: organization._count.members,
	}));
};

/** Every org the user belongs to — created and joined. */
export const countOrganizationsForUser = (userId: string) =>
	db.organization.count({ where: { members: { some: { userId } } } });

/**
 * Orgs the user owns (member role includes `owner`) — what the per-user
 * `LIMITS.<plan>.organizations` cap counts. Orgs the user merely joined
 * as admin or member do not count.
 */
export const countOwnedOrganizationsForUser = (userId: string) =>
	db.organization.count({
		where: { members: { some: { userId, ...roleListMatches("owner") } } },
	});

/**
 * Pending invitations addressed to an email — the no-org landing/onboarding
 * surfaces list these so invitees can accept without any membership yet.
 * Better Auth's list-user-invitations endpoint 403s for org-less users,
 * so this is queried server-side and passed down as props.
 *
 * Verified emails only (`emailVerified: true` — the type makes callers
 * check): anyone can sign up with an invited address, and the listed ids
 * are enough to accept. Unverified, the list is empty.
 */
export const listPendingInvitationsForUser = async (user: {
	email: string;
	emailVerified: true;
}) => {
	if (user.emailVerified !== true) return [];
	return db.invitation.findMany({
		where: {
			email: { equals: user.email, mode: "insensitive" },
			status: "pending",
			expiresAt: { gt: new Date() },
		},
		select: {
			id: true,
			role: true,
			organization: { select: { name: true, slug: true } },
		},
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});
};

/**
 * The organization's owner (oldest owner member) — the "creator" free-plan
 * credit grants for organizations are capped by. `null` without an owner.
 */
export const getOrganizationOwnerUserId = async (
	organizationId: string,
): Promise<string | null> => {
	const member = await db.member.findFirst({
		where: { organizationId, ...roleListMatches("owner") },
		orderBy: [{ createdAt: "asc" }, { id: "asc" }],
		select: { userId: true },
	});
	return member?.userId ?? null;
};
