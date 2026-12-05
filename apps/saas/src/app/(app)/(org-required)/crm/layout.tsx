import { config } from "@fuutu/config";
import { notFound } from "next/navigation";
import type { PropsWithChildren } from "react";
import { redirectToOrgRoute } from "@/lib/org-route";

/**
 * CRM is org-only ("Personal = me, Org = we"): no personal contact list.
 * `/crm` opens the CRM of the last-used org, or the org picker — from this
 * route's own layout, above its `loading.tsx`, so it is a real 307.
 */
export default async function CrmRouteLayout(_props: PropsWithChildren) {
	if (!config.features.crm) notFound();
	return redirectToOrgRoute("crm");
}
