import { redirect } from "next/navigation";
import { requireOrgMembership } from "@/lib/auth-server";

interface OrgPageProps {
	params: Promise<{ slug: string }>;
}

export default async function OrganizationPage({ params }: OrgPageProps) {
	const { slug } = await params;
	// The [slug] layout doesn't re-run on soft navigation.
	await requireOrgMembership(slug);
	redirect(`/organizations/${slug}/dashboard`);
}
