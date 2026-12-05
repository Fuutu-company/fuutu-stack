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
import {
	canSeeOrgSettingsSection,
	type OrgSettingsSectionKey,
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

const ROLE_KEYS: Record<string, string> = {
	owner: "organizations.settings.roleOwner",
	admin: "organizations.settings.roleAdmin",
	member: "organizations.settings.roleMember",
};

/** Members the team card lists before "Manage members". */
const TEAM_PREVIEW = 5;

/**
 * `/organizations/<slug>/dashboard` — "Org = we": who the org is (mark,
 * name, plan, your role), its numbers (members, plan, AI credits, API),
 * the team, recent activity and the actions a team needs. Replace it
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
	const roleLabel = (role: string) =>
		ROLE_KEYS[role] ? t(ROLE_KEYS[role]) : role;
	const base = `/organizations/${encodeURIComponent(slug)}`;
	// Same rule as the members section: other members' names only for those
	// who may open it (or every member with `memberDirectory` on).
	const seesTeam = sees("members");
	const teamPreview = seesTeam
		? members.slice(0, TEAM_PREVIEW)
		: members.filter((m) => m.userId === userId);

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
		{
			key: "settings",
			// General for those who manage the org, else My membership.
			href: `${base}/settings/${sees("general") ? "general" : "membership"}`,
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
				<div className="lg:col-span-12">
					<AreaKpis data={data} orgSlug={slug} can={can} />
				</div>

				<Card className="lg:col-span-6" data-testid="org-home-team">
					<CardHeader>
						<CardTitle className="text-base">
							<h2>{t("dashboard.orgHome.team")}</h2>
						</CardTitle>
						{sees("members") && (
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
						{seesTeam && members.length > TEAM_PREVIEW && (
							<p className="mt-3 text-muted-foreground text-xs">
								{t("dashboard.orgHome.moreMembers", {
									count: members.length - TEAM_PREVIEW,
								})}
							</p>
						)}
						{!seesTeam && (
							<p
								className="mt-3 text-muted-foreground text-xs"
								data-testid="org-home-team-count"
							>
								{t("dashboard.orgHome.teamCount", { count: members.length })}
							</p>
						)}
					</CardContent>
				</Card>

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

				<ActivityChart days={data.activity.days} />
				<HappeningNow feed={data.feed} />
				<PlanUsage data={data} />
			</div>
		</div>
	);
}
