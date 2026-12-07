import { authClient } from "@fuutu/auth/client";

/**
 * `organizations.create` runs through oRPC, so Better Auth's client list and
 * cookie-cached session never hear about it: refetch the list, re-read the
 * session uncached (rewrites the cookie cache), then signal `useSession()`.
 */
export async function syncOrganizationState(): Promise<void> {
	authClient.$store.notify("$listOrg");
	await authClient.getSession({ query: { disableCookieCache: true } });
	authClient.$store.notify("$sessionSignal");
}
