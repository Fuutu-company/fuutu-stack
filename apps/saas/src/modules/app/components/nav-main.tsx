"use client";

import { config } from "@fuutu/config";
import { type KnownPermission, orgCan, PERMISSIONS } from "@fuutu/rbac";
import {
	SidebarGroup,
	SidebarGroupLabel,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
} from "@fuutu/ui";
import { Settings, UserCog } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useOrgRole } from "../organizations/use-org-role";
import {
	ACCOUNT_SETTINGS_PATH,
	getAccountItems,
	getMainItems,
	getOrgSettingsItems,
	type MainNavItem,
	orgSettingsBase,
} from "./nav-config";
import { NavGroup } from "./nav-group";
import { PendingLabel } from "./pending-label";
import { orgSlugOf, useShellPathname, useShellPreview } from "./shell-preview";
import { useShellContext } from "./use-shell-context";

export function NavMain() {
	const preview = useShellPreview();
	const pathname = useShellPathname();
	const t = useTranslations();
	const orgSlug = orgSlugOf(pathname);
	// A shell preview never loads a real organization, and the shell loads
	// only the user's own: a soft navigation to another slug must not ask
	// the API about it (owner review K13).
	const { active } = useShellContext();
	const liveOrgRole = useOrgRole(preview || !active ? null : orgSlug);
	const orgRole = preview ? preview.orgRole : liveOrgRole;
	const inOrg = orgSlug !== null;

	const can = (permission: KnownPermission): boolean =>
		orgCan(orgRole, permission);
	const canViewAuditLog = can(PERMISSIONS.AUDIT_LOG.VIEW);
	// Kit items (org-scoped inside an org) + app items (app-main-nav.ts).
	const platformItems = getMainItems(orgSlug, can);
	// A plain member sees no settings section — the group is not rendered.
	const orgSettingsItems = orgSlug
		? getOrgSettingsItems(orgSlug, canViewAuditLog, can)
		: [];
	const showOrgGroup =
		inOrg &&
		config.features.organizationsMode !== "off" &&
		orgSettingsItems.length > 0;

	const isActive = (item: MainNavItem): boolean =>
		item.exact
			? pathname === item.url
			: pathname === item.url || pathname.startsWith(`${item.url}/`);

	const renderItem = (item: MainNavItem) => (
		<SidebarMenuItem key={item.titleKey}>
			<SidebarMenuButton
				tooltip={t(`navigation.${item.titleKey}`)}
				isActive={isActive(item)}
				asChild
			>
				<Link href={item.url}>
					<item.icon />
					<PendingLabel>{t(`navigation.${item.titleKey}`)}</PendingLabel>
				</Link>
			</SidebarMenuButton>
		</SidebarMenuItem>
	);

	return (
		<>
			<SidebarGroup>
				<SidebarGroupLabel>{t("navigation.groupPlatform")}</SidebarGroupLabel>
				<SidebarMenu>
					{platformItems.map((item) => renderItem(item))}
				</SidebarMenu>
			</SidebarGroup>

			{showOrgGroup && orgSlug && (
				<SidebarGroup>
					<SidebarGroupLabel>
						{t("navigation.groupOrganization")}
					</SidebarGroupLabel>
					<SidebarMenu>
						<NavGroup
							id="org-settings"
							label={t("navigation.organizationSettings")}
							icon={Settings}
							activePrefix={orgSettingsBase(orgSlug)}
							items={orgSettingsItems}
						/>
					</SidebarMenu>
				</SidebarGroup>
			)}

			{/* Account (and Administration after it) sit at the bottom, so the
			    Organization group appears in free space instead of pushing them
			    down when switching personal ↔ org. */}
			<SidebarGroup className="mt-auto">
				<SidebarGroupLabel>{t("navigation.groupAccount")}</SidebarGroupLabel>
				<SidebarMenu>
					<NavGroup
						id="account-settings"
						label={t("navigation.accountSettings")}
						icon={UserCog}
						activePrefix={ACCOUNT_SETTINGS_PATH}
						items={getAccountItems()}
					/>
				</SidebarMenu>
			</SidebarGroup>
		</>
	);
}
