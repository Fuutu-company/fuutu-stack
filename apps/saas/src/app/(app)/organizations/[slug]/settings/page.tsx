import { redirectToFirstOrgSettingsSection } from "@/lib/auth-server";

interface OrgSettingsPageProps {
	params: Promise<{ slug: string }>;
}

export default async function OrgSettingsPage({
	params,
}: OrgSettingsPageProps) {
	const { slug } = await params;
	// Admins land on General, members on My membership.
	await redirectToFirstOrgSettingsSection(slug);
}
