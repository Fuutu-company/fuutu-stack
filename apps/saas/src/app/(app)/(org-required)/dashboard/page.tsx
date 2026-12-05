import { DashboardOverview, PersonalHome } from "@app/dashboard";
import { DashboardSkeleton } from "@app/dashboard/components/dashboard-skeleton";
import { loadPersonalHome } from "@app/dashboard/load-personal-home";
import { renderSlot } from "@app/slots";
import { config } from "@fuutu/config";
import { Suspense } from "react";
import { appSlots } from "@/app-slots";
import { requireAuth } from "@/lib/auth-server";
import { redirectToOrgRoute } from "@/lib/org-route";
import {
	HeaderSkeleton,
	RouteSkeleton,
} from "@/modules/app/components/skeletons";

export default async function DashboardPage({
	searchParams,
}: {
	searchParams: Promise<{
		error?: string | string[];
		notifications?: string | string[];
	}>;
}) {
	// Forced organizations mode is org-only: no personal home. Sign-in,
	// onboarding and the logo land here and go on into the org (QA N4) —
	// from the page, not a layout (QA B01 / B4-3). No loading.tsx above:
	// its fallback would stream a 200 first and turn this 307 into a meta
	// refresh; the home suspends below instead.
	if (config.features.organizationsMode === "forced") {
		return redirectToOrgRoute("dashboard", await searchParams);
	}
	return (
		<Suspense
			fallback={
				<RouteSkeleton width="full">
					<HeaderSkeleton />
					<DashboardSkeleton />
				</RouteSkeleton>
			}
		>
			<PersonalDashboard />
		</Suspense>
	);
}

async function PersonalDashboard() {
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
