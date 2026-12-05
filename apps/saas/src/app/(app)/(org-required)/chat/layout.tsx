import { config } from "@fuutu/config";
import { notFound } from "next/navigation";
import type { PropsWithChildren } from "react";
import { redirectToOrgRoute } from "@/lib/org-route";

/**
 * Forced organizations mode bills orgs only: no personal chat (QA N4).
 * The redirect (and the 404 with the chat off) runs in this route's own
 * layout, above its `loading.tsx`: a real status code, and soft navigation
 * still shows the skeleton at once.
 */
export default async function ChatRouteLayout({ children }: PropsWithChildren) {
	if (!config.features.aiChat) notFound();
	if (config.features.organizationsMode === "forced") {
		return redirectToOrgRoute("chat");
	}
	return <>{children}</>;
}
