"use client";

import { createLogger } from "@fuutu/logs";
import {
	type QueryKey,
	useInfiniteQuery,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { orpc } from "@/utils/orpc";
import {
	flattenNotifications,
	markAllLoadedRead,
	type NotificationPages,
	type NotificationView,
	patchNotification,
	removeNotification,
} from "./notification-view";

const log = createLogger({ scope: "notifications" });

export const NOTIFICATIONS_PAGE_SIZE = 10;
const POLL_MS = 30_000;

type Pages = NotificationPages<NotificationView>;

/**
 * Data + actions behind the bell: the unread count (always polled), the
 * paged list (only while the panel is open) and optimistic mark read /
 * unread / all read / dismiss that roll back and toast on failure.
 * `enabled: false` loads nothing (a shell preview on `/design`).
 */
export function useNotifications({
	open,
	enabled = true,
}: {
	open: boolean;
	enabled?: boolean;
}) {
	const t = useTranslations("notifications");
	const queryClient = useQueryClient();

	const unreadQuery = useQuery(
		orpc.notifications.unreadCount.queryOptions({
			input: {},
			enabled,
			refetchInterval: POLL_MS,
		}),
	);

	const listQuery = useInfiniteQuery(
		orpc.notifications.list.infiniteOptions({
			input: (page: number) => ({ page, limit: NOTIFICATIONS_PAGE_SIZE }),
			initialPageParam: 1,
			getNextPageParam: (last) =>
				last.page < last.totalPages ? last.page + 1 : undefined,
			enabled: open && enabled,
			refetchInterval: open && enabled ? POLL_MS : false,
		}),
	);

	const listKey: QueryKey = orpc.notifications.list.key({ type: "infinite" });
	const countKey: QueryKey = orpc.notifications.unreadCount.queryKey({
		input: {},
	});

	/** Apply an optimistic change; returns a rollback. */
	async function optimistic(
		updateList: (data: Pages | undefined) => Pages | undefined,
		countDelta: number | "zero",
	) {
		await Promise.all([
			queryClient.cancelQueries({ queryKey: listKey }),
			queryClient.cancelQueries({ queryKey: countKey }),
		]);
		const lists = queryClient.getQueriesData<Pages>({ queryKey: listKey });
		const count = queryClient.getQueryData<{ count: number }>(countKey);
		queryClient.setQueriesData<Pages>({ queryKey: listKey }, updateList);
		if (count) {
			queryClient.setQueryData(countKey, {
				count:
					countDelta === "zero" ? 0 : Math.max(0, count.count + countDelta),
			});
		}
		return () => {
			for (const [key, data] of lists) queryClient.setQueryData(key, data);
			if (count) queryClient.setQueryData(countKey, count);
		};
	}

	function settle() {
		void queryClient.invalidateQueries({ queryKey: countKey });
		void queryClient.invalidateQueries({ queryKey: listKey });
	}

	async function run(
		rollback: () => void,
		action: () => Promise<unknown>,
		errorKey: string,
	) {
		try {
			await action();
		} catch (err) {
			rollback();
			log.error("notification action failed", { err, action: errorKey });
			toast.error(t(errorKey));
		} finally {
			settle();
		}
	}

	async function markRead(item: NotificationView) {
		if (item.readAt !== null) return;
		const rollback = await optimistic(
			(data) => patchNotification(data, item.id, { readAt: new Date() }),
			-1,
		);
		await run(
			rollback,
			() => orpc.notifications.markRead.call({ id: item.id }),
			"markReadError",
		);
	}

	async function markUnread(item: NotificationView) {
		if (item.readAt === null) return;
		const rollback = await optimistic(
			(data) => patchNotification(data, item.id, { readAt: null }),
			1,
		);
		await run(
			rollback,
			() => orpc.notifications.markUnread.call({ id: item.id }),
			"markUnreadError",
		);
	}

	async function dismiss(item: NotificationView) {
		const rollback = await optimistic(
			(data) => removeNotification(data, item.id),
			item.readAt === null ? -1 : 0,
		);
		await run(
			rollback,
			() => orpc.notifications.dismiss.call({ id: item.id }),
			"dismissError",
		);
	}

	async function markAllRead() {
		const rollback = await optimistic(
			(data) => markAllLoadedRead(data, new Date()),
			"zero",
		);
		await run(
			rollback,
			() => orpc.notifications.markAllRead.call({}),
			"markAllReadError",
		);
	}

	return {
		unreadCount: unreadQuery.data?.count ?? 0,
		items: flattenNotifications<NotificationView>(listQuery.data),
		isLoading: listQuery.isPending && open && enabled,
		isError: listQuery.isError,
		retry: () => void listQuery.refetch(),
		hasMore: listQuery.hasNextPage,
		isLoadingMore: listQuery.isFetchingNextPage,
		loadMore: () => void listQuery.fetchNextPage(),
		markRead,
		markUnread,
		markAllRead,
		dismiss,
	};
}
