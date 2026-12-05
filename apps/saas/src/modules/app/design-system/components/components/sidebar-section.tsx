"use client";

import {
	SidebarGroup,
	SidebarGroupAction,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarInput,
	SidebarMenu,
	SidebarMenuAction,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuSkeleton,
	SidebarSeparator,
} from "@fuutu/ui";
import { Bell, MoreHorizontal, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { AppShellPreview, DEMO_ORG_SLUG } from "../app-shell-preview";
import { richCode } from "../design-section";
import { DesignSubsection } from "../design-subsection";

/**
 * The real app sidebar (org switcher, nav groups, user menu) on an org
 * route. The page area lists the sidebar parts the app shell does not use
 * yet, so every part is on this page.
 */
export function SidebarSection() {
	const t = useTranslations("designSystem.components.sidebar");

	return (
		<DesignSubsection
			title={t("title")}
			description={t.rich("description", richCode)}
		>
			<AppShellPreview
				pathname={`/organizations/${DEMO_ORG_SLUG}/settings/members`}
				label={t("frameLabel")}
			>
				<div className="max-w-xs space-y-3">
					<p className="font-medium text-sm">{t("partsTitle")}</p>
					<div className="rounded-2xl bg-sidebar py-2 text-sidebar-foreground ring-1 ring-sidebar-border/60">
						<div className="px-2">
							<SidebarInput
								aria-label={t("search")}
								placeholder={t("search")}
							/>
						</div>
						<SidebarGroup>
							<SidebarGroupLabel>{t("group")}</SidebarGroupLabel>
							<SidebarGroupAction title={t("add")} aria-label={t("add")}>
								<Plus />
							</SidebarGroupAction>
							<SidebarGroupContent>
								<SidebarMenu>
									<SidebarMenuItem>
										<SidebarMenuButton>
											<Bell />
											<span>{t("notifications")}</span>
										</SidebarMenuButton>
										<SidebarMenuBadge>{t("unread")}</SidebarMenuBadge>
									</SidebarMenuItem>
									<SidebarMenuItem>
										<SidebarMenuButton>
											<span>{t("item")}</span>
										</SidebarMenuButton>
										<SidebarMenuAction aria-label={t("more")}>
											<MoreHorizontal />
										</SidebarMenuAction>
									</SidebarMenuItem>
								</SidebarMenu>
							</SidebarGroupContent>
						</SidebarGroup>
						<div className="px-2">
							<SidebarSeparator className="mx-0" />
						</div>
						<SidebarGroup>
							<SidebarGroupLabel>{t("loading")}</SidebarGroupLabel>
							<SidebarMenu>
								<SidebarMenuItem>
									<SidebarMenuSkeleton showIcon />
								</SidebarMenuItem>
							</SidebarMenu>
						</SidebarGroup>
					</div>
				</div>
			</AppShellPreview>
		</DesignSubsection>
	);
}
