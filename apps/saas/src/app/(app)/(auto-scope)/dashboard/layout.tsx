import { config } from "@fuutu/config";
import type { PropsWithChildren } from "react";
import { forwardedQuery, redirectToOrgRoute } from "@/lib/org-route";

/**
 * Forced mode has no personal home: go on into the org. Redirect in the
 * route's own layout above `loading.tsx` (a real 307); never in a shared
 * layout, no pathname check.
 */
export default async function DashboardLayout({ children }: PropsWithChildren) {
	if (config.features.organizationsMode === "forced") {
		return redirectToOrgRoute("dashboard", await forwardedQuery());
	}
	return <>{children}</>;
}
