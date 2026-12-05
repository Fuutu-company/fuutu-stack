import { config } from "@fuutu/config";
import { notFound } from "next/navigation";
import { requireOrgSettingsSection } from "@/lib/auth-server";
import { WebhookList } from "@/modules/app/webhooks/components/webhook-list";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function OrgWebhooksPage({ params }: Props) {
	if (!config.features.webhooks) notFound();
	const { slug } = await params;
	// Members go to My membership.
	await requireOrgSettingsSection(slug, "webhooks");
	return (
		<div className="mx-auto max-w-4xl">
			<WebhookList slug={slug} />
		</div>
	);
}
