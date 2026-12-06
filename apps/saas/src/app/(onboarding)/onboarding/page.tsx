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
	// Owned orgs vs the personal plan cap — shown before submit; the
	// create procedure stays the source of truth.
	const orgLimitReached =
		config.features.organizationsMode !== "off" &&
		creationAllowed &&
		!(await getOrganizationQuota(session.user.id)).canCreate;
	const canCreateOrg = creationAllowed && !orgLimitReached;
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
	// One membership (created here or an accepted invitation) completes the
	// org step — a reload, new tab or second visit never offers "Create"
	// again (QA B12). Forced mode leaves the step out entirely.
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
