import { OrgHome } from "@app/dashboard";
import { renderSlot } from "@app/slots";
import { appSlots } from "@/app-slots";
import { requireOrgMembership } from "@/lib/auth-server";

export default async function OrgDashboardPage({
	params,
}: {
	params: Promise<{ slug: string }>;
}) {
	const { slug } = await params;
	// The [slug] layout stays cached on a soft navigation (QA N10).
	const { session } = await requireOrgMembership(slug);
	const firstName = session.user.name?.trim().split(/\s+/)[0] || null;

	return (
		<div className="space-y-6">
			{renderSlot(
				appSlots.dashboardMain,
				{ orgSlug: slug, userId: session.user.id, firstName },
				<OrgHome slug={slug} userId={session.user.id} />,
			)}
			{renderSlot(appSlots.dashboard, { orgSlug: slug })}
		</div>
	);
}
