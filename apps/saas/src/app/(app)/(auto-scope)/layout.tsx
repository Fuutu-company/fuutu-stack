import type { PropsWithChildren } from "react";
import { requireOrg } from "@/lib/auth-server";

/**
 * Pages without an org in the URL: they show the personal or the org scope,
 * depending on `organizationsMode`. In forced mode a user needs an org here.
 * `/organizations` and account settings stay outside: a redirect cached in a
 * shared segment would fire again on the target. Docs: organizations/modes
 */
export default async function AutoScopeLayout({ children }: PropsWithChildren) {
	await requireOrg();
	return <>{children}</>;
}
