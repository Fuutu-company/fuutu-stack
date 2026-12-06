import { ChatLayout } from "@app/chat";
import { chatSettings } from "@app/chat/lib/chat-settings";
import { config } from "@fuutu/config";
import { PageHeader } from "@fuutu/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireOrgMembership } from "@/lib/auth-server";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function OrgChatPage({ params }: Props) {
	if (!config.features.aiChat) notFound();
	const t = await getTranslations("chat");
	const { slug } = await params;
	// The [slug] layout stays cached on a soft navigation (QA N10).
	await requireOrgMembership(slug);

	return (
		<>
			<PageHeader variant="compact" title={t("title")} />
			<ChatLayout settings={chatSettings(slug)} slug={slug} />
		</>
	);
}
