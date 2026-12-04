"use client";

import {
	Button,
	cn,
	DropdownMenuGroup,
	DropdownMenuItem,
	Skeleton,
} from "@fuutu/ui";
import { Bell, CheckCheck } from "lucide-react";
import { useNow, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { groupByDay, type NotificationView } from "../lib/notification-view";
import type { useNotifications } from "../lib/use-notifications";
import {
	NotificationItem,
	type NotificationSurface,
} from "./notification-item";

type Notifications = ReturnType<typeof useNotifications>;

/** A text button: a menu item in the dropdown, a plain button in the sheet. */
function PanelButton({
	surface,
	onAction,
	keepOpen = true,
	children,
}: {
	surface: NotificationSurface;
	onAction: () => void;
	keepOpen?: boolean;
	children: ReactNode;
}) {
	if (surface === "menu") {
		return (
			<DropdownMenuItem
				asChild
				onSelect={(event) => {
					if (keepOpen) event.preventDefault();
					onAction();
				}}
			>
				<Button
					variant="ghost"
					size="sm"
					className="h-8 cursor-pointer rounded-full focus:bg-accent"
				>
					{children}
				</Button>
			</DropdownMenuItem>
		);
	}
	return (
		<Button variant="ghost" size="sm" className="h-8" onClick={onAction}>
			{children}
		</Button>
	);
}

function Group({
	label,
	items,
	surface,
	now,
	notifications,
	onNavigate,
}: {
	label: string;
	items: NotificationView[];
	surface: NotificationSurface;
	now: Date;
	notifications: Notifications;
	onNavigate: () => void;
}) {
	const id = useId();
	if (items.length === 0) return null;
	const isMenu = surface === "menu";
	const content = (
		<>
			<p
				id={id}
				className="px-4 pt-3 pb-1 font-semibold text-muted-foreground text-xs"
			>
				{label}
			</p>
			<ul role={isMenu ? "none" : undefined} className="flex flex-col px-2">
				{items.map((item) => (
					<NotificationItem
						key={item.id}
						notification={item}
						surface={surface}
						now={now}
						onOpen={() => void notifications.markRead(item)}
						onToggleRead={() =>
							void (item.readAt === null
								? notifications.markRead(item)
								: notifications.markUnread(item))
						}
						onDismiss={() => void notifications.dismiss(item)}
						onNavigate={onNavigate}
					/>
				))}
			</ul>
		</>
	);
	return isMenu ? (
		<DropdownMenuGroup aria-labelledby={id}>{content}</DropdownMenuGroup>
	) : (
		<section aria-labelledby={id}>{content}</section>
	);
}

/**
 * The whole notification inbox: header with "mark all as read", today /
 * earlier groups, infinite loading and the empty / error states. Rendered
 * inside the desktop dropdown (`menu`) or the mobile bottom sheet (`sheet`).
 */
export function NotificationPanel({
	surface,
	notifications,
	title,
	onNavigate,
}: {
	surface: NotificationSurface;
	notifications: Notifications;
	/** The heading element (menu label or sheet title). */
	title: ReactNode;
	onNavigate: () => void;
}) {
	const t = useTranslations("notifications");
	const now = useNow({ updateInterval: 60_000 });
	const scrollRef = useRef<HTMLDivElement>(null);
	const sentinelRef = useRef<HTMLDivElement>(null);
	const { items, hasMore, isLoadingMore, loadMore } = notifications;
	const { today, earlier } = groupByDay(items, now);

	// Infinite loading: fetch the next page when the end scrolls into view.
	useEffect(() => {
		const sentinel = sentinelRef.current;
		if (!sentinel || !hasMore || typeof IntersectionObserver === "undefined") {
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting) && !isLoadingMore) {
					loadMore();
				}
			},
			{ root: scrollRef.current, rootMargin: "64px" },
		);
		observer.observe(sentinel);
		return () => observer.disconnect();
	}, [hasMore, isLoadingMore, loadMore]);

	let body: ReactNode;
	if (notifications.isLoading) {
		body = (
			<div className="flex flex-col gap-3 p-4" aria-busy="true">
				<span className="sr-only">{t("loading")}</span>
				{[0, 1, 2].map((i) => (
					<div key={i} className="flex gap-3">
						<Skeleton className="size-5 rounded-full" />
						<div className="flex flex-1 flex-col gap-1.5">
							<Skeleton className="h-4 w-2/3" />
							<Skeleton className="h-3 w-full" />
						</div>
					</div>
				))}
			</div>
		);
	} else if (notifications.isError && items.length === 0) {
		body = (
			<div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
				<p className="text-muted-foreground text-sm">{t("loadError")}</p>
				<PanelButton surface={surface} onAction={notifications.retry}>
					{t("retry")}
				</PanelButton>
			</div>
		);
	} else if (items.length === 0) {
		body = (
			<div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
				<Bell aria-hidden="true" className="size-6 text-muted-foreground" />
				<p className="font-bold font-heading text-base">{t("empty")}</p>
				<p className="text-muted-foreground text-sm">{t("emptyDescription")}</p>
			</div>
		);
	} else {
		body = (
			<>
				<Group
					label={t("today")}
					items={today}
					surface={surface}
					now={now}
					notifications={notifications}
					onNavigate={onNavigate}
				/>
				<Group
					label={t("earlier")}
					items={earlier}
					surface={surface}
					now={now}
					notifications={notifications}
					onNavigate={onNavigate}
				/>
				{hasMore && (
					<div ref={sentinelRef} className="flex justify-center p-2">
						<PanelButton surface={surface} onAction={loadMore}>
							{isLoadingMore ? t("loadingMore") : t("loadMore")}
						</PanelButton>
					</div>
				)}
			</>
		);
	}

	return (
		<div className="flex max-h-[inherit] min-h-0 flex-col">
			<div
				className={cn(
					"flex shrink-0 items-center justify-between gap-2 border-b py-2 pl-4",
					// The sheet's own close button sits in the top-right corner.
					surface === "sheet" ? "pr-12" : "pr-2",
				)}
			>
				{title}
				{notifications.unreadCount > 0 && (
					<PanelButton surface={surface} onAction={notifications.markAllRead}>
						<CheckCheck aria-hidden="true" />
						{t("markAllRead")}
					</PanelButton>
				)}
			</div>
			<div
				ref={scrollRef}
				className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2"
			>
				{body}
			</div>
		</div>
	);
}
