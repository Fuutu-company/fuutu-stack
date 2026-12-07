import { config } from "@fuutu/config";
import { notFound } from "next/navigation";
import { requireOrgMembership } from "@/lib/auth-server";
import { WebhookList } from "@/modules/app/webhooks/components/webhook-list";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function OrgWebhooksPage({ params }: Props) {
	if (!config.features.webhooks) notFound();
	const { slug } = await params;
	// The [slug] layout doesn't re-run on soft navigation.
	await requireOrgMembership(slug);
	return (
		<div className="mx-auto max-w-4xl">
			<WebhookList slug={slug} />
		</div>
	);
}
