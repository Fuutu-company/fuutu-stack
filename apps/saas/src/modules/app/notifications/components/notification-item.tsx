"use client";

import { AREA_CLASSES, cn, DropdownMenuItem } from "@fuutu/ui";
import { Check, CircleDot, X } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
	type NotificationView,
	notificationHref,
	notificationKind,
} from "../lib/notification-view";

/** `menu` = rows are menu items of the desktop dropdown; `sheet` = buttons. */
export type NotificationSurface = "menu" | "sheet";

const TONE_CLASSES = {
	muted: "text-muted-foreground",
	primary: "text-primary",
	destructive: "text-destructive",
} as const;

const ROW_ACTION =
	"flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full p-0 text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus:bg-accent focus:text-accent-foreground [&_svg]:size-4";

/** A small icon action: a menu item in the dropdown, a button in the sheet. */
function RowAction({
	surface,
	label,
	onAction,
	children,
}: {
	surface: NotificationSurface;
	label: string;
	onAction: () => void;
	children: ReactNode;
}) {
	if (surface === "menu") {
		return (
			<DropdownMenuItem
				aria-label={label}
				title={label}
				className={ROW_ACTION}
				onSelect={(event) => {
					// Keep the panel open: the row stays where it is.
					event.preventDefault();
					onAction();
				}}
			>
				{children}
			</DropdownMenuItem>
		);
	}
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			className={ROW_ACTION}
			onClick={onAction}
		>
			{children}
		</button>
	);
}

export function NotificationItem({
	notification,
	surface,
	now,
	onOpen,
	onToggleRead,
	onDismiss,
	onNavigate,
}: {
	notification: NotificationView;
	surface: NotificationSurface;
	now: Date;
	/** Row activated: mark read (and follow the link, if any). */
	onOpen: () => void;
	onToggleRead: () => void;
	onDismiss: () => void;
	/** Close the surface after following a link. */
	onNavigate: () => void;
}) {
	const t = useTranslations("notifications");
	const format = useFormatter();
	const kind = notificationKind(notification.type);
	const href = notificationHref(notification.data);
	const isUnread = notification.readAt === null;
	const Icon = kind.icon;

	const content = (
		<>
			<span
				aria-hidden="true"
				className={cn(
					"mt-2 size-2 shrink-0 rounded-full",
					isUnread ? "bg-primary" : "bg-transparent",
				)}
			/>
			<Icon
				aria-hidden="true"
				className={cn(
					"mt-0.5 size-5! shrink-0",
					kind.area ? AREA_CLASSES[kind.area].ink : TONE_CLASSES[kind.tone],
				)}
			/>
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="sr-only">
					{isUnread ? t("unreadLabel") : t("readLabel")},{" "}
					{t(`kinds.${kind.key}`)}:
				</span>
				<span
					className={cn(
						"truncate text-foreground text-sm",
						isUnread ? "font-semibold" : "font-medium",
					)}
				>
					{notification.title}
				</span>
				<span className="line-clamp-2 text-muted-foreground text-sm">
					{notification.body}
				</span>
				<span className="text-muted-foreground text-xs" data-volatile>
					<time dateTime={notification.createdAt.toISOString()}>
						{format.relativeTime(notification.createdAt, now)}
					</time>
				</span>
			</span>
		</>
	);

	const mainClass =
		"flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-lg px-2 py-2.5 text-left outline-none transition-colors hover:bg-accent focus:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50";

	let main: ReactNode;
	if (surface === "menu") {
		main = href ? (
			<DropdownMenuItem asChild className={mainClass} onSelect={onOpen}>
				<Link href={href}>{content}</Link>
			</DropdownMenuItem>
		) : (
			<DropdownMenuItem
				className={mainClass}
				onSelect={(event) => {
					event.preventDefault();
					onOpen();
				}}
			>
				{content}
			</DropdownMenuItem>
		);
	} else {
		main = href ? (
			<Link
				href={href}
				className={mainClass}
				onClick={() => {
					onOpen();
					onNavigate();
				}}
			>
				{content}
			</Link>
		) : (
			<button type="button" className={mainClass} onClick={onOpen}>
				{content}
			</button>
		);
	}

	return (
		<li
			role={surface === "menu" ? "none" : undefined}
			className="flex items-start gap-1"
			data-notification-id={notification.id}
			data-unread={isUnread || undefined}
		>
			{main}
			<span className="flex shrink-0 flex-col gap-0.5 pt-1.5">
				<RowAction
					surface={surface}
					label={isUnread ? t("markRead") : t("markUnread")}
					onAction={onToggleRead}
				>
					{isUnread ? <Check /> : <CircleDot />}
				</RowAction>
				<RowAction surface={surface} label={t("dismiss")} onAction={onDismiss}>
					<X />
				</RowAction>
			</span>
		</li>
	);
}
