import { ChatLayout } from "@app/chat";
import { chatSettings } from "@app/chat/lib/chat-settings";
import { config } from "@fuutu/config";
import { PageHeader } from "@fuutu/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { redirectToOrgRoute } from "@/lib/org-route";

export default async function ChatPage() {
	if (!config.features.aiChat) notFound();
	// Forced organizations mode bills orgs only: no personal chat (QA N4).
	if (config.features.organizationsMode === "forced") {
		return redirectToOrgRoute("chat");
	}
	const t = await getTranslations("chat");

	return (
		<>
			<PageHeader variant="compact" title={t("title")} />
			<ChatLayout settings={chatSettings()} />
		</>
	);
}
