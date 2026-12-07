import { paymentsConfig } from "@fuutu/payments/config";
import type { PropsWithChildren } from "react";
import { redirectToOrgRoute } from "@/lib/org-route";

/** Org billing happens on the org's billing page, never for the session's active org. */
export default async function ChoosePlanLayout({
	children,
}: PropsWithChildren) {
	if (paymentsConfig.billingAttachedTo === "organization") {
		return redirectToOrgRoute("settings/billing");
	}
	return <>{children}</>;
}
