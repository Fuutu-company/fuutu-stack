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
	// The [slug] layout stays cached on a soft navigation (QA N10).
	await requireOrgMembership(slug);

	return <CrmLayout slug={slug} />;
}
