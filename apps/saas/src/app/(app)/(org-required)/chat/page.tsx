import { ChatLayout } from "@app/chat";
import { chatSettings } from "@app/chat/lib/chat-settings";
import { config } from "@fuutu/config";
import { PageHeader } from "@fuutu/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

/** The personal chat; forced mode redirects from `./layout.tsx` (QA N4). */
export default async function ChatPage() {
	if (!config.features.aiChat) notFound();
	const t = await getTranslations("chat");

	return (
		<>
			<PageHeader variant="compact" title={t("title")} />
			<ChatLayout settings={chatSettings()} />
		</>
	);
}
