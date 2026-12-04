"use client";

import { authClient } from "@fuutu/auth/client";
import { authConfig } from "@fuutu/auth/config";
import { config } from "@fuutu/config";
import type { PlanId } from "@fuutu/payments/config";
import {
	Badge,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuSkeleton,
	useSidebar,
} from "@fuutu/ui";
import { useQuery } from "@tanstack/react-query";
import { Building2, ChevronsUpDown, Plus, User } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useIsPreview } from "@/modules/shared/components/preview-frame";
import { orpc } from "@/utils/orpc";
import {
	orgSlugOf,
	type ShellOrganization,
	useShellPathname,
	useShellPreview,
} from "./shell-preview";

type Org = ShellOrganization;

export function OrgSwitcher() {
	const t = useTranslations();
	const { isMobile } = useSidebar();
	const router = useRouter();
	const pathname = useShellPathname();
	const preview = useShellPreview();
	const inert = useIsPreview();
	const { data: liveOrganizations, isPending: liveOrgsLoading } =
		authClient.useListOrganizations();
	const { data: liveSession } = authClient.useSession();
	const organizations = preview ? preview.organizations : liveOrganizations;
	const orgsLoading = preview ? false : liveOrgsLoading;
	const sessionUser = preview ? preview.user : liveSession?.user;

	// Org creation gate — mirrors the server-side Better Auth predicate so
	// non-eligible users never see a create CTA (they can still reach
	// /organizations to accept pending invitations).
	const creation = authConfig.organizations.allowUserToCreateOrganization;
	const canCreateOrg =
		creation === "all" ||
		(creation === "admin" &&
			(sessionUser as { role?: string } | undefined)?.role === "admin");

	// Forced mode: no personal scope — users always operate inside an org.
	const forcedOrgs = config.features.organizationsMode === "forced";

	// Better Auth client returns untyped organization data — cast to our typed Org
	const orgs = (organizations ?? []) as Org[];

	// The org shown is the one in the URL, not the session's active org —
	// deep links and a stale active-org cookie must not show another org.
	const routeSlug = orgSlugOf(pathname);
	const inOrgRoute = routeSlug !== null;
	const active = orgs.find((org) => org.slug === routeSlug) ?? null;

	// Plans come from the same entitlement resolution the billing gates use
	// (one request for all orgs) — Better Auth's org metadata holds no plan.
	const { data: orgPlans } = useQuery(
		orpc.payments.orgPlans.list.queryOptions({
			input: {},
			enabled: !preview && orgs.length > 0,
		}),
	);
	// Owned orgs vs the personal plan cap — the "+" entry says so up front
	// instead of failing on submit (organizations.create stays the gate).
	const { data: quota } = useQuery(
		orpc.organizations.quota.queryOptions({
			input: {},
			enabled: canCreateOrg && orgs.length > 0,
		}),
	);
	const orgLimitReached = quota?.canCreate === false;

	const planByOrg = new Map<string, PlanId>(
		preview
			? Object.entries(preview.orgPlans ?? {})
			: (orgPlans?.items ?? []).map((item) => [
					item.organizationId,
					item.planId,
				]),
	);

	function getPlanLabel(org: Org | null): string {
		const planId = org ? planByOrg.get(org.id) : undefined;
		if (!planId || planId === "free") return t("dashboard.freePlan");
		return t(`payments.plans.${planId}.name`);
	}

	if (orgsLoading) {
		return (
			<SidebarMenu>
				<SidebarMenuItem>
					<SidebarMenuSkeleton showIcon />
				</SidebarMenuItem>
			</SidebarMenu>
		);
	}

	if (orgs.length === 0) {
		return (
			<SidebarMenu>
				<SidebarMenuItem>
					<SidebarMenuButton size="lg" asChild>
						<Link href="/organizations">
							<div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
								<Building2 className="size-4" />
							</div>
							<div className="grid flex-1 text-left text-sm leading-tight">
								<span className="truncate font-semibold">
									{t("navigation.organizations")}
								</span>
							</div>
						</Link>
					</SidebarMenuButton>
				</SidebarMenuItem>
			</SidebarMenu>
		);
	}

	if (orgs.length === 0 && canCreateOrg) {
		return (
			<SidebarMenu>
				<SidebarMenuItem>
					<SidebarMenuButton size="lg" asChild>
						<Link href="/organizations">
							<div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
								<Plus className="size-4" />
							</div>
							<div className="grid flex-1 text-left text-sm leading-tight">
								<span className="truncate font-semibold">
									{t("navigation.createOrganization")}
								</span>
							</div>
						</Link>
					</SidebarMenuButton>
				</SidebarMenuItem>
			</SidebarMenu>
		);
	}

	async function selectOrg(org: Org) {
		if (inert) return;
		await authClient.organization.setActive({ organizationId: org.id });
		router.push(`/organizations/${org.slug}/dashboard`);
	}

	async function selectPersonal() {
		if (inert) return;
		await authClient.organization.setActive({ organizationId: null });
		router.push("/dashboard");
	}

	return (
		<SidebarMenu>
			<SidebarMenuItem>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<SidebarMenuButton
							size="lg"
							className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
						>
							<div className="relative flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
								{inOrgRoute && active?.logo ? (
									<Image
										src={active.logo}
										alt={active.name}
										fill
										unoptimized
										className="size-full rounded-lg object-cover"
									/>
								) : inOrgRoute ? (
									<Building2 className="size-4" />
								) : (
									<User className="size-4" />
								)}
							</div>
							<div className="grid flex-1 text-left text-sm leading-tight">
								<span className="truncate font-semibold">
									{inOrgRoute
										? (active?.name ?? t("navigation.organizations"))
										: t("navigation.personalAccount")}
								</span>
								<span className="truncate text-xs">
									{inOrgRoute
										? getPlanLabel(active)
										: t("navigation.personalAccountSubtitle")}
								</span>
							</div>
							<ChevronsUpDown className="ml-auto" />
						</SidebarMenuButton>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-56 rounded-lg"
						align="start"
						side={isMobile ? "bottom" : "right"}
						sideOffset={4}
					>
						{!forcedOrgs && (
							<>
								<DropdownMenuLabel className="text-muted-foreground text-xs">
									{t("navigation.personalAccount")}
								</DropdownMenuLabel>
								<DropdownMenuItem
									onClick={selectPersonal}
									className="gap-2 p-2"
								>
									<div className="flex size-6 items-center justify-center rounded-sm border">
										<User className="size-4 shrink-0" />
									</div>
									<span className="truncate">
										{t("navigation.personalAccount")}
									</span>
								</DropdownMenuItem>
								<DropdownMenuSeparator />
							</>
						)}
						<DropdownMenuLabel className="text-muted-foreground text-xs">
							{t("navigation.organizations")}
						</DropdownMenuLabel>
						{orgs.map((org) => (
							<DropdownMenuItem
								key={org.id}
								onClick={() => selectOrg(org)}
								className="gap-2 p-2"
							>
								<div className="relative flex size-6 items-center justify-center overflow-hidden rounded-sm border">
									{org.logo ? (
										<Image
											src={org.logo}
											alt={org.name}
											fill
											unoptimized
											className="size-full object-cover"
										/>
									) : (
										<Building2 className="size-4 shrink-0" />
									)}
								</div>
								<span className="truncate">{org.name}</span>
								<Badge variant="secondary" className="ml-auto text-[10px]">
									{getPlanLabel(org)}
								</Badge>
							</DropdownMenuItem>
						))}
						<DropdownMenuSeparator />
						{canCreateOrg && orgLimitReached && quota && (
							<DropdownMenuItem
								className="gap-2 p-2"
								disabled
								data-testid="org-switcher-limit"
							>
								<div className="flex size-6 items-center justify-center rounded-md border bg-background">
									<Plus className="size-4" />
								</div>
								<div className="text-muted-foreground">
									{t("navigation.createOrganizationLimit", {
										owned: quota.owned,
										limit: String(quota.limit),
									})}
								</div>
							</DropdownMenuItem>
						)}
						{canCreateOrg && !orgLimitReached && (
							<DropdownMenuItem className="gap-2 p-2" asChild>
								<Link href="/organizations">
									<div className="flex size-6 items-center justify-center rounded-md border bg-background">
										<Plus className="size-4" />
									</div>
									<div className="font-medium text-muted-foreground">
										{t("navigation.createOrganization")}
									</div>
								</Link>
							</DropdownMenuItem>
						)}
					</DropdownMenuContent>
				</DropdownMenu>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}
