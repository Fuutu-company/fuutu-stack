import { authConfig } from "@fuutu/auth/config";
import {
	getAccountSecurityStatus,
	listOrganizationCardsForUser,
	listPendingInvitationsForUser,
} from "@fuutu/db";
import { getOrganizationQuota } from "@fuutu/payments";
import type { PersonalHomeProps } from "./components/personal-home";

/** One round of queries, no client waterfall. */
export async function loadPersonalHome(user: {
	id: string;
	email: string;
	emailVerified?: boolean | null;
	role?: string | null;
}): Promise<Omit<PersonalHomeProps, "firstName">> {
	const creation = authConfig.organizations.allowUserToCreateOrganization;
	const canCreateOrg =
		creation === "all" || (creation === "admin" && user.role === "admin");
	// Unverified: no invitations (anyone can sign up with an invited address).
	const emailVerified = user.emailVerified === true;
	const [organizations, invitations, security, quota] = await Promise.all([
		listOrganizationCardsForUser(user.id),
		emailVerified
			? listPendingInvitationsForUser({ email: user.email, emailVerified })
			: Promise.resolve([]),
		getAccountSecurityStatus(user.id),
		canCreateOrg ? getOrganizationQuota(user.id) : Promise.resolve(null),
	]);
	return {
		userEmail: user.email,
		organizations,
		invitations: invitations.map((inv) => ({
			id: inv.id,
			organizationName: inv.organization.name,
			role: inv.role ?? "member",
		})),
		emailVerified,
		security,
		canCreateOrg,
		quota,
	};
}
