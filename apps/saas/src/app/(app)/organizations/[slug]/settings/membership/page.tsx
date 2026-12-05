import { requireOrgSettingsSection } from "@/lib/auth-server";
import { OrgMembership } from "@/modules/app/organizations/org-membership";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function MembershipPage({ params }: Props) {
	const { slug } = await params;
	const { org, role } = await requireOrgSettingsSection(slug, "membership");
	return (
		<div className="mx-auto max-w-4xl">
			<OrgMembership slug={slug} orgName={org.name} role={role} />
		</div>
	);
}
