import { redirectToFirstOrgSettingsSection } from "@/lib/auth-server";

interface OrgSettingsPageProps {
	params: Promise<{ slug: string }>;
}

export default async function OrgSettingsPage({
	params,
}: OrgSettingsPageProps) {
	const { slug } = await params;
	// Admins land on General; a plain member sees no section and lands on
	// the org home (the (app) layout already redirected a direct request).
	await redirectToFirstOrgSettingsSection(slug);
}
