import type { PropsWithChildren } from "react";
import { requireOrg } from "@/lib/auth-server";

/**
 * Every app page that needs an organization in forced organizations mode
 * (no-op in "on" and "off"). `requireOrg` sends a user without one to
 * /organizations, which — like the account settings — lives outside this
 * group: layouts are not re-rendered on soft navigation, so a redirect
 * cached in a segment the target shares fires again on the target itself
 * (QA B4-3, the class of QA B01). New pages that need an organization
 * go here; the system admin area does not (QA N6: `(app)/admin`).
 */
export default async function OrgRequiredLayout({
	children,
}: PropsWithChildren) {
	await requireOrg();
	return <>{children}</>;
}
