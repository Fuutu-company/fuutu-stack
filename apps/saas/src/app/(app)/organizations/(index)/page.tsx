import { authConfig } from "@fuutu/auth/config";
import { listPendingInvitationsForUser } from "@fuutu/db";
import { getOrganizationQuota } from "@fuutu/payments";
import { requireAuth } from "@/lib/auth-server";
import { OrganizationsList } from "@/modules/app/organizations/organizations-list";

export default async function OrganizationsPage() {
	const session = await requireAuth();
	const orgCreation = authConfig.organizations.allowUserToCreateOrganization;
	const canCreateOrg =
		orgCreation === "all" ||
		(orgCreation === "admin" &&
			(session.user as { role?: string }).role === "admin");
	// Owned orgs vs the personal plan cap — shown before submit; the
	// create procedure stays the source of truth.
	const quota = canCreateOrg
		? await getOrganizationQuota(session.user.id)
		: null;
	// Unverified: no invitations (anyone can sign up with an invited
	// address) — the page asks the user to verify the email instead.
	const emailVerified = session.user.emailVerified === true;
	const pendingInvitations = emailVerified
		? (
				await listPendingInvitationsForUser({
					email: session.user.email,
					emailVerified,
				})
			).map((inv) => ({
				id: inv.id,
				organizationName: inv.organization.name,
				role: inv.role ?? "member",
			}))
		: [];
	return (
		<div className="mx-auto max-w-6xl">
			<OrganizationsList
				canCreateOrg={canCreateOrg}
				orgLimit={
					quota && !quota.canCreate ? { owned: quota.owned } : undefined
				}
				pendingInvitations={pendingInvitations}
				emailVerified={emailVerified}
				userEmail={session.user.email}
			/>
		</div>
	);
}
