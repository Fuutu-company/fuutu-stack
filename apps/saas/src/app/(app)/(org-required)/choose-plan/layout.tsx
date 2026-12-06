import { paymentsConfig } from "@fuutu/payments/config";
import type { PropsWithChildren } from "react";
import { redirectToOrgRoute } from "@/lib/org-route";

/**
 * Org billing is org-only: plans are bought on the billing page of the org
 * in the URL — never for the session's active org from here. The redirect
 * runs in this route's own layout, above its `loading.tsx`: a real 307,
 * and soft navigation still shows the skeleton at once.
 */
export default async function ChoosePlanLayout({
	children,
}: PropsWithChildren) {
	if (paymentsConfig.billingAttachedTo === "organization") {
		return redirectToOrgRoute("settings/billing");
	}
	return <>{children}</>;
}
