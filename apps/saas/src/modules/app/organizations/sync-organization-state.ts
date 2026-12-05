import { authClient } from "@fuutu/auth/client";

/**
 * Re-syncs Better Auth's client state after an organization was created
 * (or joined) outside its own client calls — `organizations.create` runs
 * through oRPC, so the client's list atom and the cookie-cached session
 * never hear about it and the switcher stays stale until a reload.
 *
 * - `$listOrg` refetches `useListOrganizations()` (switcher, breadcrumbs)
 * - an uncached `getSession` rewrites the session cookie cache, which
 *   still holds the previous `activeOrganizationId` for up to its maxAge
 * - `$sessionSignal` refetches `useSession()` from that fresh cookie
 */
export async function syncOrganizationState(): Promise<void> {
	authClient.$store.notify("$listOrg");
	await authClient.getSession({ query: { disableCookieCache: true } });
	authClient.$store.notify("$sessionSignal");
}
