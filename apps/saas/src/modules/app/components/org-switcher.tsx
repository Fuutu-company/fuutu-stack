"use client";

import { useOrgRole } from "@app/organizations/use-org-role";
import { authClient } from "@fuutu/auth/client";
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
import { Check, ChevronsUpDown, Plus, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { canCreateOrganization } from "@/modules/app/organizations/can-create-organization";
import { CreateOrganizationDialog } from "@/modules/app/organizations/create-organization-dialog";
import { useIsPreview } from "@/modules/shared/components/preview-frame";
import { orpc } from "@/utils/orpc";
import { OrgMark } from "./org-mark";
import type { ShellOrganization } from "./shell-preview";
import { useShellPreview } from "./shell-preview";
import { useShellContext } from "./use-shell-context";

type Org = ShellOrganization;

/** Member roles the kit names; anything else is shown as stored. */
const ROLE_KEYS: Record<string, string> = {
	owner: "organizations.settings.roleOwner",
	admin: "organizations.settings.roleAdmin",
	member: "organizations.settings.roleMember",
};

/**
 * The sidebar's "where am I?" anchor. The trigger shows the context the
 * URL is in — an org (mark, name, your role, plan badge) or Personal (in
 * forced organizations mode, which has no personal workspace: "choose an
 * organization") — and the menu switches between them. Without organizations it is an
 * explicit call to action: create the first one (dialog) or, when the
 * user may not create, join one via `/organizations` (invitations).
 */
export function OrgSwitcher() {
	const t = useTranslations();
	const { isMobile } = useSidebar();
	const router = useRouter();
	const preview = useShellPreview();
	const inert = useIsPreview();
	const { organizations: orgs, loading, routeSlug, active } = useShellContext();
	const { data: liveSession } = authClient.useSession();
	const sessionUser = preview ? preview.user : liveSession?.user;
	// Only the user's own organizations — never a request for another slug.
	const liveRole = useOrgRole(preview || !active ? null : routeSlug);
	const role = preview ? preview.orgRole : liveRole;
	const inOrgRoute = routeSlug !== null;

	// Org creation gate — mirrors the server-side Better Auth predicate so
	// non-eligible users never see a create CTA (they can still reach
	// /organizations to accept pending invitations).
	const canCreateOrg = canCreateOrganization(
		sessionUser as { role?: string | null } | undefined,
	);
	const [creating, setCreating] = useState(false);

	// Forced mode is org-only (QA N4): no "Personal Account" anywhere —
	// outside an org route (account settings, the org picker) the trigger
	// asks to choose an org, and the menu lists only organizations.
	const forcedOrgs = config.features.organizationsMode === "forced";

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
			enabled: !preview && canCreateOrg && orgs.length > 0,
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

	// Orgs holding a plan support assigned by hand (`manualBilling`).
	const manualOrgs = new Set(
		(orgPlans?.items ?? [])
			.filter((item) => item.hasManual)
			.map((item) => item.organizationId),
	);

	function getPlanLabel(org: Org | null): string {
		const planId = org ? planByOrg.get(org.id) : undefined;
		if (!planId || planId === "free") return t("dashboard.freePlan");
		const name = t(`payments.plans.${planId}.name`);
		return org && manualOrgs.has(org.id)
			? t("payments.manualBilling.switcherLabel", { plan: name })
			: name;
	}

	function roleLabel(value: string | undefined): string | null {
		if (!value) return null;
		const key = ROLE_KEYS[value];
		return key ? t(key) : value;
	}

	function openCreate() {
		if (!inert) setCreating(true);
	}

	if (loading) {
		return (
			<SidebarMenu>
				<SidebarMenuItem>
					{/* The trigger's height (size="lg"): the items below stay put. */}
					<SidebarMenuSkeleton showIcon className="h-12" />
				</SidebarMenuItem>
			</SidebarMenu>
		);
	}

	if (orgs.length === 0) {
		const content = (
			<>
				<div className="flex aspect-square size-8 items-center justify-center rounded-lg border border-sidebar-border border-dashed">
					{canCreateOrg ? (
						<Plus className="size-4" />
					) : (
						<UserPlus className="size-4" />
					)}
				</div>
				<div className="grid flex-1 text-left text-sm leading-tight">
					<span className="truncate font-semibold">
						{t(
							canCreateOrg
								? "navigation.createFirstOrganization"
								: "navigation.joinOrganization",
						)}
					</span>
					<span className="truncate text-muted-foreground text-xs">
						{t(
							canCreateOrg
								? "navigation.createFirstOrganizationHint"
								: "navigation.joinOrganizationHint",
						)}
					</span>
				</div>
			</>
		);
		return (
			<SidebarMenu>
				<SidebarMenuItem>
					{canCreateOrg ? (
						<SidebarMenuButton
							size="lg"
							onClick={openCreate}
							data-testid="org-switcher-create-first"
						>
							{content}
						</SidebarMenuButton>
					) : (
						<SidebarMenuButton size="lg" asChild>
							<Link href="/organizations" data-testid="org-switcher-join">
								{content}
							</Link>
						</SidebarMenuButton>
					)}
					<CreateOrganizationDialog
						open={creating}
						onOpenChange={setCreating}
					/>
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

	const activeRole = inOrgRoute ? roleLabel(role) : null;

	return (
		<SidebarMenu>
			<SidebarMenuItem>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<SidebarMenuButton
							size="lg"
							className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
							data-testid="org-switcher-trigger"
							data-context={
								inOrgRoute ? "organization" : forcedOrgs ? "none" : "personal"
							}
						>
							{inOrgRoute ? (
								<OrgMark name={active?.name ?? ""} logo={active?.logo} />
							) : (
								<OrgMark name="" personal={!forcedOrgs} none={forcedOrgs} />
							)}
							<div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
								<span className="truncate font-semibold">
									{inOrgRoute || forcedOrgs
										? (active?.name ?? t("navigation.organizations"))
										: t("navigation.personalAccount")}
								</span>
								<span className="truncate text-muted-foreground text-xs">
									{inOrgRoute
										? activeRole
											? t("navigation.yourRole", { role: activeRole })
											: getPlanLabel(active)
										: forcedOrgs
											? t("navigation.chooseOrganization")
											: t("navigation.personalAccountSubtitle")}
								</span>
							</div>
							{inOrgRoute && activeRole && (
								<Badge
									variant="secondary"
									className="text-[10px]"
									data-testid="org-switcher-plan"
								>
									{getPlanLabel(active)}
								</Badge>
							)}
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
									<OrgMark name="" personal size="xs" />
									<span className="truncate">
										{t("navigation.personalAccount")}
									</span>
									{!inOrgRoute && <Check className="ml-auto size-4" />}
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
								<OrgMark name={org.name} logo={org.logo} size="xs" />
								<span className="truncate">{org.name}</span>
								<Badge variant="secondary" className="ml-auto text-[10px]">
									{getPlanLabel(org)}
								</Badge>
								{active?.id === org.id && <Check className="size-4" />}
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
							<DropdownMenuItem className="gap-2 p-2" onSelect={openCreate}>
								<div className="flex size-6 items-center justify-center rounded-md border bg-background">
									<Plus className="size-4" />
								</div>
								<div className="font-medium text-muted-foreground">
									{t("navigation.createOrganization")}
								</div>
							</DropdownMenuItem>
						)}
					</DropdownMenuContent>
				</DropdownMenu>
				<CreateOrganizationDialog open={creating} onOpenChange={setCreating} />
			</SidebarMenuItem>
		</SidebarMenu>
	);
}
