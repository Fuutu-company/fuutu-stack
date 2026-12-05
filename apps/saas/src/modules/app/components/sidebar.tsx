"use client";

import { authClient } from "@fuutu/auth/client";
import { type UserWithRole, userHasPermission } from "@fuutu/auth/types";
import { config } from "@fuutu/config";
import { PERMISSIONS, SYSTEM_POLICY, SystemAccessControl } from "@fuutu/rbac";
import {
	BrandLogo,
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarRail,
	useSidebar,
} from "@fuutu/ui";
import { LocaleSwitcher } from "@shared/components/locale-switcher";
import { Palette, Shield } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { isFocusedRoute } from "./focus-routes";
import { ADMIN_PATH, getAdminItems } from "./nav-config";
import { NavGroup } from "./nav-group";
import { NavMain } from "./nav-main";
import { NavUser } from "./nav-user";
import { OrgSwitcher } from "./org-switcher";
import { useShellPathname, useShellPreview } from "./shell-preview";
import { ThemeToggle } from "./theme-toggle";

const ac = new SystemAccessControl(SYSTEM_POLICY);

export function AppSidebar({
	initialSeesAdmin = false,
}: {
	/**
	 * Server-side admin flag for the first paint, until the client session
	 * has loaded — the Administration group must not pop in and move the
	 * bottom-anchored Account group.
	 */
	initialSeesAdmin?: boolean;
} = {}) {
	const t = useTranslations();
	const preview = useShellPreview();
	const { data: session } = authClient.useSession();
	const user = preview
		? preview.user
		: (session?.user as UserWithRole | undefined);
	const userIsAdmin = user
		? userHasPermission(ac, user, PERMISSIONS.VIEW_ADMIN)
		: !preview && initialSeesAdmin;
	const { isMobile, setOpenMobile } = useSidebar();
	const pathname = useShellPathname();

	// Auto-close the mobile sidebar after every navigation.
	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger
	useEffect(() => {
		if (isMobile) {
			setOpenMobile(false);
		}
	}, [pathname, isMobile, setOpenMobile]);

	// Onboarding and other guided flows get no navigation.
	if (isFocusedRoute(pathname)) return null;

	return (
		<Sidebar collapsible="icon" variant="floating">
			<SidebarHeader>
				{/* Static app logo + name — name hidden when sidebar collapsed to icon */}
				<Link href="/dashboard" className="flex items-center gap-2.5 px-2 py-2">
					<BrandLogo
						size="md"
						alt={config.app.name}
						className="size-7 dark:invert"
					/>
					<span className="font-semibold text-foreground text-sm tracking-tight group-data-[collapsible=icon]:hidden">
						{config.app.name}
					</span>
				</Link>

				{/* Org switcher — below app logo, only in org mode */}
				{config.features.organizationsMode !== "off" && <OrgSwitcher />}
			</SidebarHeader>
			<SidebarContent>
				<NavMain />
				{userIsAdmin && (
					<SidebarGroup>
						<SidebarGroupLabel>
							{t("navigation.groupAdministration")}
						</SidebarGroupLabel>
						<SidebarMenu>
							<NavGroup
								id="admin"
								label={t("navigation.admin")}
								icon={Shield}
								activePrefix={ADMIN_PATH}
								items={getAdminItems()}
							/>
							{config.features.designSystem && (
								<SidebarMenuItem>
									<SidebarMenuButton
										asChild
										isActive={pathname.startsWith("/design")}
									>
										<Link href="/design">
											<Palette />
											<span>{t("navigation.design")}</span>
										</Link>
									</SidebarMenuButton>
								</SidebarMenuItem>
							)}
						</SidebarMenu>
					</SidebarGroup>
				)}
			</SidebarContent>
			<SidebarFooter>
				{/* Locale + theme — mobile only, above user profile */}
				<div className="flex items-center justify-between gap-1 px-2 py-1 md:hidden">
					<LocaleSwitcher />
					<ThemeToggle />
				</div>
				<NavUser />
			</SidebarFooter>
			<SidebarRail />
		</Sidebar>
	);
}
