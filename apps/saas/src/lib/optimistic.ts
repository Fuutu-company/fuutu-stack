import type { QueryClient, QueryKey } from "@tanstack/react-query";

type OptimisticCache = Pick<
	QueryClient,
	"cancelQueries" | "invalidateQueries" | "getQueryData" | "setQueryData"
>;

export interface OptimisticOptions<TData, TVariables> {
	/** The cache entry the UI reads (e.g. `fullOrganizationQueryKey(slug)`). */
	queryKey: QueryKey;
	/** The change as the server will make it — pure, returns new data. */
	update: (data: TData, variables: TVariables) => TData;
	/**
	 * Runs after the cache was restored. Tell the user what was undone — a
	 * toast naming the item ("Invite to x@y.com was not sent") — because the
	 * row they just saw is gone again.
	 */
	onRollback?: (error: unknown, variables: TVariables) => void;
}

export interface OptimisticContext {
	rollback: () => void;
}

/**
 * Optimistic UI for TanStack Query mutations, as `useMutation` handlers:
 *
 *   useMutation({
 *     mutationFn: (email) => orpc.….invite.call({ email }),
 *     ...optimisticUpdate(queryClient, {
 *       queryKey,
 *       update: (org, email) => ({ ...org, invitations: [...org.invitations, draft(email)] }),
 *       onRollback: (_e, email) => toast.error(t("inviteRolledBack", { email })),
 *     }),
 *   });
 *
 * 1. `onMutate` cancels in-flight reads of the key (so a late response
 *    cannot overwrite the optimistic state), snapshots it and applies
 *    `update` — the UI changes in the same frame as the click.
 * 2. `onError` restores the snapshot and calls `onRollback`.
 * 3. `onSettled` refetches the key either way, so the server stays the
 *    source of truth (real ids, server-side defaults).
 *
 * Use it for changes the server almost always accepts (rename, toggle,
 * invite, remove). Not for payments, irreversible deletes or anything whose
 * result the user must see confirmed — show a pending button there.
 */
export function optimisticUpdate<TData, TVariables>(
	cache: OptimisticCache,
	{ queryKey, update, onRollback }: OptimisticOptions<TData, TVariables>,
) {
	return {
		onMutate: async (variables: TVariables): Promise<OptimisticContext> => {
			await cache.cancelQueries({ queryKey });
			const snapshot = cache.getQueryData<TData>(queryKey);
			if (snapshot === undefined) return { rollback: () => {} };
			cache.setQueryData<TData>(queryKey, update(snapshot, variables));
			return {
				rollback: () => cache.setQueryData<TData>(queryKey, snapshot),
			};
		},
		onError: (
			error: unknown,
			variables: TVariables,
			context: OptimisticContext | undefined,
		) => {
			context?.rollback();
			onRollback?.(error, variables);
		},
		onSettled: () => cache.invalidateQueries({ queryKey }),
	};
}
