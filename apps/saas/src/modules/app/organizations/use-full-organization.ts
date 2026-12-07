"use client";

import { authClient } from "@fuutu/auth/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { orpc } from "@/utils/orpc";

export function fullOrganizationQueryKey(slug: string) {
	return ["auth", "organization", "full", slug] as const;
}

/**
 * One shared cache entry per slug. Membership gates UI, so it refetches on
 * every mount, never retries, and 403/404 resolves to `null` silently.
 */
export function useFullOrganization(slug: string | null | undefined) {
	return useQuery({
		queryKey: fullOrganizationQueryKey(slug ?? ""),
		enabled: Boolean(slug),
		staleTime: 0,
		refetchOnMount: "always",
		retry: false,
		meta: { silent: true },
		queryFn: async () => {
			const res = await authClient.organization.getFullOrganization({
				query: { organizationSlug: slug ?? "" },
			});
			if (res.error) {
				if (res.error.status === 403 || res.error.status === 404) return null;
				throw new Error(res.error.message ?? "Failed to load organization");
			}
			return res.data ?? null;
		},
	});
}

/** Call after any org mutation; `remove` drops the entry, `plansOnly` refreshes plan badges. */
export function useInvalidateOrganization() {
	const queryClient = useQueryClient();
	return useCallback(
		async (
			slug: string,
			options?: { remove?: boolean; plansOnly?: boolean },
		) => {
			const key = fullOrganizationQueryKey(slug);
			if (options?.remove) {
				queryClient.removeQueries({ queryKey: key });
			}
			const tasks: Promise<void>[] = [
				queryClient.invalidateQueries({
					queryKey: orpc.payments.orgPlans.list.key(),
				}),
			];
			if (!options?.plansOnly) {
				authClient.$store.notify("$listOrg");
				if (!options?.remove) {
					tasks.push(queryClient.invalidateQueries({ queryKey: key }));
				}
			}
			await Promise.all(tasks);
		},
		[queryClient],
	);
}
