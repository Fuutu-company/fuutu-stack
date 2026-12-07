import { db } from "../client";
import { roleListMatches } from "./role-list";

export const getOrganizationBySlug = (slug: string) =>
	db.organization.findUnique({ where: { slug } });

export const getOrganizationById = (id: string) =>
	db.organization.findUnique({ where: { id } });

/** Org with members, for API-key contexts where Better Auth cannot resolve a session. */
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

/** One member by member id, user id or email, without loading the full member list. */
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

/** Binds sign-up to the exact invite: id AND email must match, so a link cannot be reused for another address. */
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

/** Pending, unexpired invitations; seat-limit checks count them as reserved seats. */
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

/** Whether `email` once accepted an invite, to tell "you lost access" from "no such org". */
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

/** Which of `userIds` are current members (whose IP and user agent the org log may show). */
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

/** The user's member role, or `null`; API-key checks re-read it per request so removed members lose access immediately. */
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

/** Every org the user belongs to, with their role. */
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

/** The user's organizations for the personal home: identity, role and member count. */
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

/** Created and joined orgs. */
export const countOrganizationsForUser = (userId: string) =>
	db.organization.count({ where: { members: { some: { userId } } } });

/** Orgs the user owns: what `LIMITS.<plan>.organizations` counts. */
export const countOwnedOrganizationsForUser = (userId: string) =>
	db.organization.count({
		where: { members: { some: { userId, ...roleListMatches("owner") } } },
	});

/**
 * Pending invitations for an email (Better Auth's endpoint 403s for org-less users).
 * Verified emails only: anyone can sign up with an invited address, and the ids suffice to accept.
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

/** Oldest owner member, the "creator" org plan grants are capped by; `null` without one. */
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
