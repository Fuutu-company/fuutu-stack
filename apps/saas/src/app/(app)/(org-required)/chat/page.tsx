import { ChatLayout } from "@app/chat";
import { chatSettings } from "@app/chat/lib/chat-settings";
import { config } from "@fuutu/config";
import { PageHeader } from "@fuutu/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { redirectToOrgRoute } from "@/lib/org-route";
import { ChatSkeleton } from "@/modules/app/components/route-skeletons";
import { RouteSkeleton } from "@/modules/app/components/skeletons";

export default async function ChatPage() {
	if (!config.features.aiChat) notFound();
	// Forced organizations mode bills orgs only: no personal chat (QA N4).
	// No loading.tsx above: the redirect must be a 307, not a meta refresh
	// after a streamed fallback — the chat suspends below instead.
	if (config.features.organizationsMode === "forced") {
		return redirectToOrgRoute("chat");
	}
	return (
		<Suspense
			fallback={
				<RouteSkeleton width="full" className="space-y-4">
					<ChatSkeleton />
				</RouteSkeleton>
			}
		>
			<PersonalChat />
		</Suspense>
	);
}

async function PersonalChat() {
	const t = await getTranslations("chat");

	return (
		<>
			<PageHeader variant="compact" title={t("title")} />
			<ChatLayout settings={chatSettings()} />
		</>
	);
}
