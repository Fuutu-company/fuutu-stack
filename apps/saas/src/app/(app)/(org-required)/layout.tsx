import type { PropsWithChildren } from "react";
import { requireOrg } from "@/lib/auth-server";

/**
 * Pages that need an org in forced mode. `/organizations` and account
 * settings stay outside: a redirect cached in a shared segment would fire
 * again on the target. Docs: organizations/modes
 */
export default async function OrgRequiredLayout({
	children,
}: PropsWithChildren) {
	await requireOrg();
	return <>{children}</>;
}
