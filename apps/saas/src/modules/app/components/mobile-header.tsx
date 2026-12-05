"use client";

import { config } from "@fuutu/config";
import { BrandLogo, Button, useSidebar } from "@fuutu/ui";
import { Menu } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { NotificationBell } from "@/modules/app/notifications/components/notification-bell";
import { isFocusedRoute } from "./focus-routes";
import { OrgMark } from "./org-mark";
import { useShellPathname } from "./shell-preview";
import { SignOutButton } from "./sign-out-button";
import { useShellContext } from "./use-shell-context";

export function MobileHeader() {
	const tNav = useTranslations("navigation");
	const { toggleSidebar } = useSidebar();
	const orgsOn = config.features.organizationsMode !== "off";
	// Onboarding is a focused flow: no navigation sheet, just a way out.
	const focused = isFocusedRoute(useShellPathname());

	return (
		<header className="sticky top-0 z-50 flex h-14 items-center justify-between gap-3 bg-background px-4 md:hidden">
			<div className="flex min-w-0 items-center gap-2.5">
				<Link
					href="/dashboard"
					className="flex shrink-0 items-center gap-2.5"
					aria-label={orgsOn ? config.app.name : undefined}
				>
					<BrandLogo
						size="md"
						alt={config.app.name}
						className="size-7 dark:invert"
					/>
					{!orgsOn && (
						<span className="font-bold font-heading text-foreground text-sm tracking-heading">
							{config.app.name}
						</span>
					)}
				</Link>
				{orgsOn && <MobileContext />}
			</div>
			{focused ? (
				<SignOutButton iconOnly />
			) : (
				<div className="flex shrink-0 items-center gap-1">
					<NotificationBell surface="sheet" />
					<Button
						variant="ghost"
						size="icon"
						className="h-8 w-8 shrink-0"
						onClick={toggleSidebar}
						aria-label={tNav("aria.toggleNavigation")}
					>
						<Menu className="size-5" />
					</Button>
				</div>
			)}
		</header>
	);
}

/**
 * The context the page is in (org or Personal), so "where am I?" is
 * answered without opening the sidebar sheet. Forced organizations mode
 * has no personal workspace: outside an org route it says "Organizations".
 */
function MobileContext() {
	const tNav = useTranslations("navigation");
	const { routeSlug, active } = useShellContext();
	const inOrg = routeSlug !== null;
	const forced = config.features.organizationsMode === "forced";
	const name = inOrg
		? (active?.name ?? "")
		: tNav(forced ? "organizations" : "personalAccount");

	return (
		<span
			className="flex min-w-0 items-center gap-2 border-border border-l pl-2.5"
			data-testid="mobile-context"
			data-context={inOrg ? "organization" : forced ? "none" : "personal"}
		>
			{inOrg ? (
				<OrgMark name={name} logo={active?.logo} size="xs" />
			) : (
				<OrgMark name="" personal={!forced} none={forced} size="xs" />
			)}
			<span className="truncate font-semibold text-foreground text-sm">
				{name}
			</span>
		</span>
	);
}
