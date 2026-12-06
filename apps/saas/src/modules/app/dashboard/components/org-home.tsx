"use client";

import { OrgMark } from "@app/components/org-mark";
import { useFullOrganization } from "@app/organizations/use-full-organization";
import { config } from "@fuutu/config";
import { type KnownPermission, orgCan, PERMISSIONS } from "@fuutu/rbac";
import {
	Badge,
	Button,
	Card,
	CardAction,
	CardContent,
	CardHeader,
	CardTitle,
	PageHeader,
} from "@fuutu/ui";
import { useQuery } from "@tanstack/react-query";
import {
	CreditCard,
	KeyRound,
	MessageSquare,
	Settings,
	UserPlus,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { orgRoleLabel } from "@/modules/app/organizations/org-role-label";
import {
	canSeeOrgSettingsSection,
	firstVisibleOrgSettingsSection,
	type OrgSettingsSectionKey,
	orgSettingsSectionHref,
} from "@/modules/app/organizations/settings-sections";
import { orpc } from "@/utils/orpc";
import { ActivityChart } from "./activity-chart";
import { AreaKpis } from "./area-kpis";
import { DashboardLoadError } from "./dashboard-overview";
import { DashboardSkeleton } from "./dashboard-skeleton";
import { HappeningNow } from "./happening-now";
import { PlanUsage } from "./plan-usage";

type Member = {
	id: string;
	userId: string;
	role: string;
	user?: { name?: string | null; email?: string | null };
};

/** Members the team card lists before "Manage members". */
const TEAM_PREVIEW = 5;

/**
 * `/organizations/<slug>/dashboard` — "Org = we": who the org is (mark,
 * name, plan, your role), its numbers (members, plan, AI credits, API),
 * the team, recent activity and the actions a team needs. Every card
 * about configuring the org follows the viewer's permissions: a plain
 * member uses the app and never configures it, so they get no team,
 * billing, credits or API cards and no settings action. Replace it
 * through `appSlots.dashboardMain`.
 */
export function OrgHome({ slug, userId }: { slug: string; userId: string }) {
	const t = useTranslations();
	const orgQuery = useFullOrganization(slug);
	const org = orgQuery.data ?? null;
	const organizationId = org?.id;

	const overview = useQuery({
		...orpc.dashboard.overview.queryOptions({
			input: organizationId ? { organizationId } : {},
		}),
		enabled: Boolean(organizationId),
	});
	const data = overview.data;

	const members = (org?.members ?? []) as Member[];
	const myRole = members.find((m) => m.userId === userId)?.role;
	const can = (permission: KnownPermission) => orgCan(myRole, permission);
	const sees = (key: OrgSettingsSectionKey) =>
		canSeeOrgSettingsSection(key, can);
	const roleLabel = (role: string) => orgRoleLabel(t, role);
	const base = `/organizations/${encodeURIComponent(slug)}`;
	// Team management is a settings concern: the card is only for those
	// who may open the members section (the full-org read lists only the
	// viewer for everyone else).
	const seesTeam = sees("members");
	const teamPreview = members.slice(0, TEAM_PREVIEW);
	const firstSettings = firstVisibleOrgSettingsSection(can);

	if (overview.isError || (orgQuery.isSuccess && !org)) {
		return (
			<DashboardLoadError
				retrying={overview.isFetching || orgQuery.isFetching}
				onRetry={() => {
					if (!org) void orgQuery.refetch();
					else void overview.refetch();
				}}
			/>
		);
	}

	if (!org || !data) return <DashboardSkeleton />;

	const planName = t(`payments.plans.${data.planId}.name`);
	// "Invite member" sits in the header — not repeated here.
	const actions = [
		config.features.payments &&
			sees("billing") && {
				key: "billing",
				href: `${base}/settings/billing`,
				icon: <CreditCard />,
				label: t("dashboard.orgHome.actions.billing"),
			},
		sees("apiKeys") && {
			key: "apiKeys",
			href: `${base}/settings/api-keys`,
			icon: <KeyRound />,
			label: t("dashboard.orgHome.actions.apiKeys"),
		},
		config.features.aiChat && {
			key: "chat",
			href: `${base}/chat`,
			icon: <MessageSquare />,
			label: t("dashboard.orgHome.actions.chat"),
		},
		// Only for a role that sees a settings section (not a plain member).
		firstSettings && {
			key: "settings",
			href: orgSettingsSectionHref(slug, firstSettings.key),
			icon: <Settings />,
			label: t("dashboard.orgHome.actions.settings"),
		},
	].filter(Boolean) as {
		key: string;
		href: string;
		icon: React.ReactNode;
		label: string;
	}[];

	return (
		<div className="space-y-6" data-testid="org-home">
			<PageHeader
				title={
					<span className="flex items-center gap-4">
						<OrgMark name={org.name} logo={org.logo} size="lg" />
						<span className="min-w-0 break-words">{org.name}</span>
					</span>
				}
				description={
					myRole
						? t("dashboard.orgHome.subtitleWithRole", {
								plan: planName,
								role: roleLabel(myRole),
							})
						: t("dashboard.orgHome.subtitle", { plan: planName })
				}
				actions={
					can(PERMISSIONS.INVITE_MEMBER) && sees("members") ? (
						<Button asChild>
							<Link href={`${base}/settings/members`}>
								<UserPlus className="size-4" />
								{t("dashboard.inviteMember")}
							</Link>
						</Button>
					) : null
				}
			/>
			<div className="grid gap-4 lg:grid-cols-12">
				<AreaKpis
					data={data}
					orgSlug={slug}
					can={can}
					className="lg:col-span-12"
				/>

				{seesTeam && (
					<Card className="lg:col-span-6" data-testid="org-home-team">
						<CardHeader>
							<CardTitle className="text-base">
								<h2>{t("dashboard.orgHome.team")}</h2>
							</CardTitle>
							{seesTeam && (
								<CardAction>
									<Button variant="ghost" size="xs" asChild>
										<Link href={`${base}/settings/members`}>
											{t("dashboard.orgHome.manageMembers")}
										</Link>
									</Button>
								</CardAction>
							)}
						</CardHeader>
						<CardContent>
							<ul className="grid gap-2">
								{teamPreview.map((member) => {
									const name =
										member.user?.name || member.user?.email || member.userId;
									return (
										<li
											key={member.id}
											className="flex items-center gap-2 text-sm"
										>
											<OrgMark name={name} size="xs" />
											<span className="min-w-0 flex-1 truncate">{name}</span>
											<Badge variant="outline">{roleLabel(member.role)}</Badge>
										</li>
									);
								})}
							</ul>
							{members.length > TEAM_PREVIEW && (
								<p className="mt-3 text-muted-foreground text-xs">
									{t("dashboard.orgHome.moreMembers", {
										count: members.length - TEAM_PREVIEW,
									})}
								</p>
							)}
						</CardContent>
					</Card>
				)}

				{actions.length > 0 && (
					<Card className="lg:col-span-6" data-testid="org-home-actions">
						<CardHeader>
							<CardTitle className="text-base">
								<h2>{t("dashboard.orgHome.quickActions")}</h2>
							</CardTitle>
						</CardHeader>
						<CardContent className="grid gap-2 sm:grid-cols-2">
							{actions.map((action) => (
								<Button
									key={action.key}
									variant="outline"
									className="justify-start [&>svg]:size-4"
									asChild
								>
									<Link href={action.href}>
										{action.icon}
										{action.label}
									</Link>
								</Button>
							))}
						</CardContent>
					</Card>
				)}

				<ActivityChart days={data.activity.days} />
				<HappeningNow feed={data.feed} />
				{/* Plan limits are billing: only for a role that sees it. */}
				{sees("billing") && <PlanUsage data={data} />}
			</div>
		</div>
	);
}
