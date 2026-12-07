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
	// The [slug] layout doesn't re-run on soft navigation.
	await requireOrgMembership(slug);
	// Admins land on General; a plain member sees no section and lands on the org home.
	await redirectToFirstOrgSettingsSection(slug);
}
