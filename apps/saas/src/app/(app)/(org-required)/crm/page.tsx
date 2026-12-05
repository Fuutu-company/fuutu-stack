import { config } from "@fuutu/config";
import { notFound } from "next/navigation";

/**
 * Never rendered with CRM on: `/crm` is org-only and redirects into an org
 * from `./layout.tsx`, above `./loading.tsx` (a real 307). The page only
 * makes the route exist.
 */
export default function CrmPage() {
	if (!config.features.crm) notFound();
	return null;
}
