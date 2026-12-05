import { redirect } from "next/navigation";
import { requireOrgMembership } from "@/lib/auth-server";

interface OrgPageProps {
	params: Promise<{ slug: string }>;
}

export default async function OrganizationPage({ params }: OrgPageProps) {
	const { slug } = await params;
	// The [slug] layout stays cached on a soft navigation (QA N10).
	await requireOrgMembership(slug);
	redirect(`/organizations/${slug}/dashboard`);
}
