import { redirect } from "next/navigation";
import { requireOrgMembership } from "@/lib/auth-server";

interface OrgSettingsPageProps {
	params: Promise<{ slug: string }>;
}

export default async function OrgSettingsPage({
	params,
}: OrgSettingsPageProps) {
	const { slug } = await params;
	// The [slug] layout stays cached on a soft navigation (QA N10).
	await requireOrgMembership(slug);
	redirect(`/organizations/${slug}/settings/general`);
}
