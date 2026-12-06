import {
	redirectToFirstOrgSettingsSection,
	requireOrgMembership,
} from "@/lib/auth-server";

interface OrgSettingsPageProps {
	params: Promise<{ slug: string }>;
}

export default async function OrgSettingsPage({
	params,
}: OrgSettingsPageProps) {
	const { slug } = await params;
	// The [slug] layout stays cached on a soft navigation (QA N10).
	await requireOrgMembership(slug);
	// Admins land on General; a plain member
	// sees no section and lands on the org home (a direct request already
	// got a real 307 from the [slug] layout).
	await redirectToFirstOrgSettingsSection(slug);
}
