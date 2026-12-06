"use client";

import { consentBannerVisible } from "@fuutu/analytics";
import { openConsentBanner } from "@fuutu/analytics/consent";
import { authClient } from "@fuutu/auth/client";
import { authConfig } from "@fuutu/auth/config";
import type { UserWithRole } from "@fuutu/auth/types";
import { config } from "@fuutu/config";
import { paymentsConfig } from "@fuutu/payments/config";
import { orgCan } from "@fuutu/rbac";
import {
	Avatar,
	AvatarFallback,
	AvatarImage,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	Skeleton,
	useSidebar,
} from "@fuutu/ui";
import {
	BadgeCheck,
	ChevronsUpDown,
	CreditCard,
	FileText,
	LogOut,
	Scale,
	ShieldCheck,
	Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getLegalLinks } from "@/lib/legal-links";
import { canSeeOrgSettingsSection } from "@/modules/app/organizations/settings-sections";
import { useOrgRole } from "@/modules/app/organizations/use-org-role";
import { useIsPreview } from "@/modules/shared/components/preview-frame";
import { ACCOUNT_SETTINGS_PATH, orgBillingHref } from "./nav-config";
import { orgSlugOf, useShellPathname, useShellPreview } from "./shell-preview";
import { useShellContext } from "./use-shell-context";

function getInitials(name: string, email: string): string {
	const nameLetter = name?.trim()?.[0] ?? "";
	const emailLetter = email?.trim()?.[0] ?? "";
	return (nameLetter + emailLetter).toUpperCase() || "??";
}

export function NavUser() {
	const t = useTranslations("navigation");
	const tConsent = useTranslations("consent");
	const tLegal = useTranslations("legal");
	const legal = getLegalLinks(useLocale());
	const router = useRouter();
	const pathname = useShellPathname();
	const preview = useShellPreview();
	const inert = useIsPreview();
	const { isMobile } = useSidebar();
	const { data: session, isPending: sessionPending } = authClient.useSession();
	const [isSigningOut, setIsSigningOut] = useState(false);

	// Better Auth client returns untyped session data — cast to our typed UserWithRole
	const user = preview
		? preview.user
		: (session?.user as UserWithRole | undefined);
	const isPending = preview ? false : sessionPending;

	const orgsOn = config.features.organizationsMode !== "off";
	const orgSlug = orgSlugOf(pathname);
	const billingHref = orgsOn
		? orgSlug
			? orgBillingHref(orgSlug)
			: null
		: "/choose-plan";
	// Org billing: upgrade the org in the URL, not the session's active org.
	const upgradeHref =
		orgSlug && paymentsConfig.billingAttachedTo === "organization"
			? orgBillingHref(orgSlug)
			: "/choose-plan";
	// Inside an org, billing links only for roles that open its billing
	// section — a member manages nothing there.
	// Only the user's own organizations — a soft navigation to another
	// slug must not ask the API about it (owner review K13).
	const { active } = useShellContext();
	const liveOrgRole = useOrgRole(preview || !active ? null : orgSlug);
	const orgRole = preview ? preview.orgRole : liveOrgRole;
	const showOrgBilling =
		!orgSlug ||
		paymentsConfig.billingAttachedTo !== "organization" ||
		canSeeOrgSettingsSection("billing", (permission) =>
			orgCan(orgRole, permission),
		);

	async function handleSignOut() {
		if (inert) return;
		setIsSigningOut(true);
		await authClient.signOut({
			fetchOptions: {
				onSuccess: () => {
					router.push(authConfig.redirects.afterSignOut);
					router.refresh();
				},
			},
		});
		setIsSigningOut(false);
	}

	if (isPending || !user) {
		return (
			<SidebarMenu>
				<SidebarMenuItem>
					<SidebarMenuButton
						size="lg"
						className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
						disabled
						aria-label={t("aria.loadingUserAccount")}
					>
						<Skeleton className="h-8 w-8 rounded-lg" />
						<div className="grid flex-1 gap-1">
							<Skeleton className="h-3 w-20" />
							<Skeleton className="h-3 w-28" />
						</div>
					</SidebarMenuButton>
				</SidebarMenuItem>
			</SidebarMenu>
		);
	}

	const initials = getInitials(user.name, user.email);

	return (
		<SidebarMenu>
			<SidebarMenuItem>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<SidebarMenuButton
							size="lg"
							className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
						>
							<Avatar className="h-8 w-8 rounded-lg">
								{user.image ? (
									<AvatarImage src={user.image} alt={user.name} />
								) : null}
								<AvatarFallback className="rounded-lg">
									{initials}
								</AvatarFallback>
							</Avatar>
							<div className="grid flex-1 text-left text-sm leading-tight">
								<span className="truncate font-semibold">{user.name}</span>
								<span className="truncate text-xs">{user.email}</span>
							</div>
							<ChevronsUpDown className="ml-auto size-4" />
						</SidebarMenuButton>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-56 rounded-lg"
						side={isMobile ? "bottom" : "right"}
						align="end"
						sideOffset={4}
					>
						<DropdownMenuLabel className="p-0 font-normal">
							<div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
								<Avatar className="h-8 w-8 rounded-lg">
									{user.image ? (
										<AvatarImage src={user.image} alt={user.name} />
									) : null}
									<AvatarFallback className="rounded-lg">
										{initials}
									</AvatarFallback>
								</Avatar>
								<div className="grid flex-1 text-left text-sm leading-tight">
									<span className="truncate font-semibold">{user.name}</span>
									<span className="truncate text-xs">{user.email}</span>
								</div>
							</div>
						</DropdownMenuLabel>
						<DropdownMenuSeparator />
						{showOrgBilling && (
							<>
								<DropdownMenuGroup>
									<DropdownMenuItem asChild>
										<Link href={upgradeHref}>
											<Sparkles />
											{t("upgradeToPro")}
										</Link>
									</DropdownMenuItem>
								</DropdownMenuGroup>
								<DropdownMenuSeparator />
							</>
						)}
						<DropdownMenuGroup>
							<DropdownMenuItem asChild>
								<Link href={ACCOUNT_SETTINGS_PATH}>
									<BadgeCheck />
									{t("account")}
								</Link>
							</DropdownMenuItem>
							{!showOrgBilling ? null : billingHref ? (
								<DropdownMenuItem asChild>
									<Link href={billingHref}>
										<CreditCard />
										{t("billing")}
									</Link>
								</DropdownMenuItem>
							) : (
								<DropdownMenuItem disabled>
									<CreditCard />
									{t("billingSelectOrg")}
								</DropdownMenuItem>
							)}
							{consentBannerVisible() && (
								<DropdownMenuItem
									onSelect={inert ? undefined : openConsentBanner}
								>
									<ShieldCheck />
									{tConsent("privacySettings")}
								</DropdownMenuItem>
							)}
							{legal && (
								<>
									<DropdownMenuItem asChild>
										<a href={legal.privacy}>
											<FileText />
											{tLegal("privacy")}
										</a>
									</DropdownMenuItem>
									<DropdownMenuItem asChild>
										<a href={legal.imprint}>
											<Scale />
											{tLegal("imprint")}
										</a>
									</DropdownMenuItem>
								</>
							)}
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
						<DropdownMenuItem onClick={handleSignOut} disabled={isSigningOut}>
							<LogOut />
							{t("signOut")}
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}
