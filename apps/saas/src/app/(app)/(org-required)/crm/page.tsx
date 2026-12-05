import { config } from "@fuutu/config";
import { notFound } from "next/navigation";
import { redirectToOrgRoute } from "@/lib/org-route";

/**
 * CRM is org-only ("Personal = me, Org = we"): no personal contact list.
 * `/crm` opens the CRM of the last-used org, or the org picker.
 */
export default async function CrmPage() {
	if (!config.features.crm) notFound();
	return redirectToOrgRoute("crm");
}
