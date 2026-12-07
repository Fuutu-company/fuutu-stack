import {
	requireOrgMembership,
	requireOrgSettingsSection,
} from "@/lib/auth-server";
import { OrgSettingsDanger } from "@/modules/app/organizations/org-settings-danger";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function DangerPage({ params }: Props) {
	const { slug } = await params;
	// The [slug] layout doesn't re-run on soft navigation.
	await requireOrgMembership(slug);
	await requireOrgSettingsSection(slug, "danger");
	return (
		<div className="mx-auto max-w-4xl">
			<OrgSettingsDanger slug={slug} />
		</div>
	);
}
