import { config } from "@fuutu/config";
import { notFound } from "next/navigation";

/** Never rendered with CRM on (`./layout.tsx` redirects); only makes the route exist. */
export default function CrmPage() {
	if (!config.features.crm) notFound();
	return null;
}
