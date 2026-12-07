import { authConfig } from "@fuutu/auth/config";
import { config } from "@fuutu/config";
import {
	countOrganizationsForUser,
	listPendingInvitationsForUser,
} from "@fuutu/db";
import { getOrganizationQuota } from "@fuutu/payments";
import { requireAuth } from "@/lib/auth-server";
import { OnboardingWizard } from "@/modules/app/onboarding/onboarding-wizard";

export default async function OnboardingPage() {
	const session = await requireAuth();
	const orgCreation = authConfig.organizations.allowUserToCreateOrganization;
	const creationAllowed =
		orgCreation === "all" ||
		(orgCreation === "admin" &&
			(session.user as { role?: string }).role === "admin");
	// Shown before submit; the create procedure stays the source of truth.
	const orgLimitReached =
		config.features.organizationsMode !== "off" &&
		creationAllowed &&
		!(await getOrganizationQuota(session.user.id)).canCreate;
	const canCreateOrg = creationAllowed && !orgLimitReached;
	// Unverified: no invitations (anyone can sign up with an invited address).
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
	// A membership completes the org step, so "Create" is never offered again.
	const belongsToOrganization =
		config.features.organizationsMode !== "off" &&
		(await countOrganizationsForUser(session.user.id)) > 0;
	const hasOrganization =
		config.features.organizationsMode === "forced" && belongsToOrganization;
	return (
		<div className="container mx-auto px-4 py-12 md:py-20">
			<OnboardingWizard
				initialName={session.user.name ?? ""}
				userEmail={session.user.email}
				canCreateOrg={canCreateOrg}
				orgLimitReached={orgLimitReached}
				pendingInvitations={pendingInvitations}
				emailVerified={emailVerified}
				hasOrganization={hasOrganization}
				belongsToOrganization={belongsToOrganization}
				impersonating={Boolean(
					(session.session as { impersonatedBy?: string | null })
						.impersonatedBy,
				)}
			/>
		</div>
	);
}
