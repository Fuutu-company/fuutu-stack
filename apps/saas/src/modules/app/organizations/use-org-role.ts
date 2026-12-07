"use client";

import { authClient } from "@fuutu/auth/client";
import { useFullOrganization } from "./use-full-organization";

/**
 * By slug, not `useActiveOrganization()`: the active org may differ or be stale.
 */
export function useOrgRole(slug: string | null): string | undefined {
	const { data: session } = authClient.useSession();
	const { data: org } = useFullOrganization(slug);
	const userId = session?.user.id;
	if (!userId) return undefined;
	return org?.members?.find((m) => m.userId === userId)?.role;
}
