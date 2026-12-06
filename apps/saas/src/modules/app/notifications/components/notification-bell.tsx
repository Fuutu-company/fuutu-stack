"use client";

import {
	Button,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuTrigger,
	Sheet,
	SheetContent,
	SheetDescription,
	SheetTitle,
	SheetTrigger,
} from "@fuutu/ui";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useShellPreview } from "@/modules/app/components/shell-preview";
import { useNotifications } from "../lib/use-notifications";
import { NotificationPanel } from "./notification-panel";

/** `?notifications=open` opens the bell once (old `/notifications` links). */
export const OPEN_PARAM = "notifications";

/** Same breakpoint as the headers: the mobile header is `md:hidden`. */
const MOBILE_QUERY = "(max-width: 767px)";

function useOpenFromUrl(
	surface: "menu" | "sheet",
	setOpen: (open: boolean) => void,
	enabled = true,
) {
	useEffect(() => {
		if (!enabled) return;
		// Both headers mount a bell; only the one visible at this width opens.
		const mobile = window.matchMedia(MOBILE_QUERY).matches;
		if ((surface === "sheet") !== mobile) return;
		const url = new URL(window.location.href);
		if (url.searchParams.get(OPEN_PARAM) !== "open") return;
		url.searchParams.delete(OPEN_PARAM);
		window.history.replaceState(window.history.state, "", url);
		setOpen(true);
	}, [surface, setOpen, enabled]);
}

/**
 * The notification inbox. `menu` (desktop header) is a dropdown anchored to
 * the bell; `sheet` (mobile header) is a bottom sheet. Both render the same
 * panel — there is no separate notifications page.
 */
export function NotificationBell({
	surface = "menu",
}: {
	surface?: "menu" | "sheet";
}) {
	const t = useTranslations("notifications");
	const tCommon = useTranslations("common");
	const [open, setOpen] = useState(false);
	// A shell preview (the `/design` page) shows its demo count, loads
	// nothing and changes nothing.
	const preview = useShellPreview();
	const live = useNotifications({ open, enabled: !preview });
	const notifications = preview
		? {
				...live,
				unreadCount: preview.unreadNotifications ?? 0,
				markRead: async () => {},
				markUnread: async () => {},
				markAllRead: async () => {},
				dismiss: async () => {},
			}
		: live;
	const { unreadCount } = notifications;
	useOpenFromUrl(surface, setOpen, !preview);
	const close = () => setOpen(false);

	const trigger = (
		<Button
			variant="ghost"
			size="icon"
			className="relative"
			aria-label={
				unreadCount > 0
					? t("bellAriaUnread", { count: unreadCount })
					: t("bellAria")
			}
		>
			<Bell className="size-4" />
			{unreadCount > 0 && (
				<span
					aria-hidden="true"
					className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-bold text-[10px] text-primary-foreground"
				>
					{unreadCount > 9 ? t("moreThanNine") : unreadCount}
				</span>
			)}
		</Button>
	);

	if (surface === "sheet") {
		return (
			<Sheet open={open} onOpenChange={setOpen}>
				<SheetTrigger asChild>{trigger}</SheetTrigger>
				<SheetContent
					side="bottom"
					closeLabel={tCommon("close")}
					className="flex max-h-[85dvh] flex-col gap-0 p-0 pt-2"
				>
					<SheetDescription className="sr-only">
						{t("unreadSummary", { count: unreadCount })}
					</SheetDescription>
					<NotificationPanel
						surface="sheet"
						notifications={notifications}
						onNavigate={close}
						title={
							<SheetTitle className="font-bold font-heading text-base">
								{t("title")}
							</SheetTitle>
						}
					/>
				</SheetContent>
			</Sheet>
		);
	}

	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
			<DropdownMenuContent
				align="end"
				aria-label={t("title")}
				className="flex max-h-[min(36rem,var(--radix-dropdown-menu-content-available-height))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl p-0"
			>
				<NotificationPanel
					surface="menu"
					notifications={notifications}
					onNavigate={close}
					title={
						<DropdownMenuLabel className="p-0 font-bold font-heading text-base">
							{t("title")}
						</DropdownMenuLabel>
					}
				/>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
