import { CrmLayout } from "@app/crm";
import { config } from "@fuutu/config";
import { notFound } from "next/navigation";
import { requireOrgMembership } from "@/lib/auth-server";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function OrgCrmPage({ params }: Props) {
	if (!config.features.crm) notFound();
	const { slug } = await params;
	// The [slug] layout doesn't re-run on soft navigation.
	await requireOrgMembership(slug);

	return <CrmLayout slug={slug} />;
}
