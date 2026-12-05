import { config } from "@fuutu/config";
import type { PropsWithChildren } from "react";
import { forwardedQuery, redirectToOrgRoute } from "@/lib/org-route";

/**
 * Forced organizations mode is org-only: no personal home. Sign-in,
 * onboarding and the logo land here and go on into the org (QA N4). The
 * redirect runs in this route's own layout, above its `loading.tsx`: a
 * real 307 instead of a meta refresh after a streamed skeleton, and soft
 * navigation still shows the skeleton at once. Never in a layout shared
 * with other routes, and no pathname check (QA B01 / B4-3).
 */
export default async function DashboardLayout({ children }: PropsWithChildren) {
	if (config.features.organizationsMode === "forced") {
		return redirectToOrgRoute("dashboard", await forwardedQuery());
	}
	return <>{children}</>;
}
