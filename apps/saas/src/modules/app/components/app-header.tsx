"use client";

import {
	Breadcrumb,
	BreadcrumbItem,
	BreadcrumbLink,
	BreadcrumbList,
	BreadcrumbPage,
	BreadcrumbSeparator,
	Separator,
	SidebarTrigger,
} from "@fuutu/ui";
import { LocaleSwitcher } from "@shared/components/locale-switcher";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";
import { NotificationBell } from "@/modules/app/notifications/components/notification-bell";
import { type BreadcrumbSegment, buildBreadcrumbs } from "./breadcrumbs";
import { isFocusedRoute } from "./focus-routes";
import { useShellPathname, useShellTab } from "./shell-preview";
import { SignOutButton } from "./sign-out-button";
import { ThemeToggle } from "./theme-toggle";
import { useShellContext } from "./use-shell-context";

function useBreadcrumbs(): BreadcrumbSegment[] {
	const pathname = useShellPathname();
	const tab = useShellTab();
	// The name from the user's own organizations (or the shell preview's) —
	// never a request for a slug the user is not in (owner review K13).
	const { active } = useShellContext();
	return buildBreadcrumbs(pathname, tab, active?.name);
}

function BreadcrumbLabel({
	crumbs,
	t,
}: {
	crumbs: BreadcrumbSegment;
	t: (key: string) => string;
}) {
	return <>{crumbs.labelKey ? t(crumbs.labelKey) : crumbs.label}</>;
}

export interface AppHeaderProps {
	/** `appSlots.headerActions`, rendered by the server layout — before the bell. */
	actions?: React.ReactNode;
}

export function AppHeader({ actions }: AppHeaderProps) {
	const t = useTranslations("navigation");
	const crumbs = useBreadcrumbs();
	const focused = isFocusedRoute(useShellPathname());

	return (
		<header className="hidden h-14 shrink-0 items-center gap-2 bg-transparent px-4 md:flex md:px-8">
			{!focused && (
				<>
					<SidebarTrigger className="-ml-1" />
					<Separator
						orientation="vertical"
						className="mr-2 data-[orientation=vertical]:h-4"
					/>
				</>
			)}
			{/* One line at any width (QA N13): the crumbs shrink and truncate,
			    the current page keeps its full name. */}
			<Breadcrumb label={t("breadcrumb.ariaLabel")} className="min-w-0 flex-1">
				<BreadcrumbList className="flex-nowrap font-semibold text-sm">
					{crumbs.map((crumb, index) => {
						const isLast = index === crumbs.length - 1;
						return (
							<React.Fragment key={`crumb-${index}`}>
								{index > 0 && (
									<BreadcrumbSeparator className="hidden shrink-0 md:block" />
								)}
								<BreadcrumbItem
									className={`${index > 0 ? "hidden md:flex" : ""} ${isLast ? "shrink-0" : "min-w-0"}`}
								>
									{isLast || !crumb.href ? (
										<BreadcrumbPage className={isLast ? undefined : "truncate"}>
											<BreadcrumbLabel crumbs={crumb} t={t} />
										</BreadcrumbPage>
									) : (
										<BreadcrumbLink asChild className="truncate">
											<Link href={crumb.href}>
												<BreadcrumbLabel crumbs={crumb} t={t} />
											</Link>
										</BreadcrumbLink>
									)}
								</BreadcrumbItem>
							</React.Fragment>
						);
					})}
				</BreadcrumbList>
			</Breadcrumb>
			<div className="ml-auto flex items-center gap-1">
				{actions}
				<NotificationBell />
				{focused && <SignOutButton />}
				<LocaleSwitcher />
				<ThemeToggle />
			</div>
		</header>
	);
}
