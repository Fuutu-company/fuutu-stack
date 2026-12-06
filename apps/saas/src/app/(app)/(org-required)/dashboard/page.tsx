import { DashboardOverview, PersonalHome } from "@app/dashboard";
import { loadPersonalHome } from "@app/dashboard/load-personal-home";
import { renderSlot } from "@app/slots";
import { config } from "@fuutu/config";
import { appSlots } from "@/app-slots";
import { requireAuth } from "@/lib/auth-server";

/** The personal home; forced mode redirects from `./layout.tsx` (QA N4). */
export default async function DashboardPage() {
	const session = await requireAuth();
	const firstName = session.user.name?.trim().split(/\s+/)[0] || null;

	// Organizations on: the personal home ("Personal = me" — my orgs,
	// invitations, security); off: the one dashboard with personal billing.
	// Loaded only when the app did not replace it via `dashboardMain`.
	const kitHome = appSlots.dashboardMain ? null : config.features
			.organizationsMode !== "off" ? (
		<PersonalHome
			firstName={firstName}
			{...(await loadPersonalHome(session.user))}
		/>
	) : (
		<DashboardOverview
			firstName={firstName}
			userId={session.user.id}
			orgSlug={null}
		/>
	);

	return (
		<div className="space-y-6">
			{renderSlot(
				appSlots.dashboardMain,
				{ orgSlug: null, userId: session.user.id, firstName },
				kitHome,
			)}
			{renderSlot(appSlots.dashboard, { orgSlug: null })}
		</div>
	);
}
