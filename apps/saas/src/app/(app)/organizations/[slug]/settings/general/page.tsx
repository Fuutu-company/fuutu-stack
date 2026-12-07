import {
	requireOrgMembership,
	requireOrgSettingsSection,
} from "@/lib/auth-server";
import { OrgSettingsGeneral } from "@/modules/app/organizations/org-settings-general";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function GeneralPage({ params }: Props) {
	const { slug } = await params;
	// The [slug] layout doesn't re-run on soft navigation.
	await requireOrgMembership(slug);
	await requireOrgSettingsSection(slug, "general");
	return (
		<div className="mx-auto max-w-4xl">
			<OrgSettingsGeneral slug={slug} />
		</div>
	);
}
