import { config } from "@fuutu/config";
import { notFound } from "next/navigation";
import type { PropsWithChildren } from "react";
import { redirectToOrgRoute } from "@/lib/org-route";

/**
 * Forced mode bills orgs only: no personal chat. Redirect in the route's own
 * layout, above `loading.tsx`, for a real status code.
 */
export default async function ChatRouteLayout({ children }: PropsWithChildren) {
	if (!config.features.aiChat) notFound();
	if (config.features.organizationsMode === "forced") {
		return redirectToOrgRoute("chat");
	}
	return <>{children}</>;
}
