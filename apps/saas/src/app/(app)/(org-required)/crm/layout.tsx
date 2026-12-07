import { config } from "@fuutu/config";
import { notFound } from "next/navigation";
import type { PropsWithChildren } from "react";
import { redirectToOrgRoute } from "@/lib/org-route";

/** CRM is org-only; the redirect is in the route's own layout so it is a real 307. */
export default async function CrmRouteLayout(_props: PropsWithChildren) {
	if (!config.features.crm) notFound();
	return redirectToOrgRoute("crm");
}
