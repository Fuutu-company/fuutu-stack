"use client";

import { AreaTile, Badge, Button, Card } from "@fuutu/ui";
import { cn } from "@fuutu/utils/cn";
import {
	CreditCard,
	KeyRound,
	MessageSquare,
	Sparkles,
	UserPlus,
	Users,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import {
	MOCK_ACTIVITY,
	MOCK_MEMBERS,
	type MockActivity,
	type MockOrg,
} from "./mock-data";
import { OrgAvatar } from "./org-avatar";

export type OrgDirection = "calm" | "accent";

/**
 * Concept Part C, organization home: "Org = we" — team, plan, credits,
 * recent audit activity and the actions a team needs. Two identity
 * directions: A keeps the page calm (large mark + name), B adds an
 * accent band so the org context is unmistakable.
 */
export function OrgHome({
	org,
	direction,
}: {
	org: MockOrg;
	direction: OrgDirection;
}) {
	const t = useTranslations("orgConcept");
	const format = useFormatter();
	const planName = t(`plans.${org.plan}`);

	return (
		<div className="space-y-6">
			<div
				className={cn(
					"flex flex-wrap items-center gap-4",
					direction === "accent" &&
						"rounded-3xl bg-area-users p-6 text-area-users-foreground shadow-sm",
				)}
			>
				<OrgAvatar name={org.name} logo={org.logo} size="lg" />
				<div className="min-w-0 flex-1 space-y-1">
					<div className="flex flex-wrap items-center gap-2">
						<h2 className="truncate font-extrabold font-heading text-3xl tracking-heading">
							{org.name}
						</h2>
						<Badge variant={direction === "accent" ? "default" : "secondary"}>
							{planName}
						</Badge>
						<Badge variant="outline">{t(`roles.${org.role}`)}</Badge>
					</div>
					<p
						className={cn(
							"text-sm",
							direction === "calm" && "text-muted-foreground",
						)}
					>
						{t("org.scope")}
					</p>
				</div>
				<Button>
					<UserPlus className="size-4" />
					{t("org.invite")}
				</Button>
			</div>

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<AreaTile
					aligned
					area="users"
					title={t("org.members")}
					icon={<Users />}
					value={org.members}
					description={t("org.membersValue", {
						count: org.members,
						max: org.seats,
					})}
				/>
				<AreaTile
					aligned
					area="billing"
					title={t("org.plan")}
					icon={<CreditCard />}
					value={planName}
					description={
						org.renewsAt
							? t("org.renews", {
									date: format.dateTime(new Date(org.renewsAt), {
										dateStyle: "medium",
									}),
								})
							: undefined
					}
				/>
				<AreaTile
					aligned
					area="ai"
					title={t("org.credits")}
					icon={<Sparkles />}
					value={format.number(org.creditsUsed / org.creditsTotal, {
						style: "percent",
					})}
					description={t("org.creditsValue", {
						used: format.number(org.creditsUsed, { notation: "compact" }),
						total: format.number(org.creditsTotal, { notation: "compact" }),
					})}
				/>
				<AreaTile
					aligned
					area="api"
					title={t("org.apiKeys")}
					icon={<KeyRound />}
					value={org.apiKeys}
					description={t("org.apiKeysValue", { count: org.apiKeys })}
				/>
			</div>

			<div className="grid gap-4 lg:grid-cols-3">
				<Card className="gap-3 p-5">
					<div className="flex items-baseline justify-between">
						<h3 className="font-bold font-heading">{t("org.team")}</h3>
						<Button variant="ghost" size="xs">
							{t("org.viewAll")}
						</Button>
					</div>
					<ul className="space-y-2">
						{MOCK_MEMBERS.map((member) => (
							<li key={member.id} className="flex items-center gap-2 text-sm">
								<OrgAvatar name={member.name} logo={null} size="sm" />
								<span className="flex-1 truncate">{member.name}</span>
								<Badge variant="outline">{t(`roles.${member.role}`)}</Badge>
							</li>
						))}
					</ul>
				</Card>

				<Card className="gap-3 p-5">
					<div className="flex items-baseline justify-between">
						<h3 className="font-bold font-heading">{t("org.activity")}</h3>
						<Button variant="ghost" size="xs">
							{t("org.viewAll")}
						</Button>
					</div>
					<ul className="space-y-3">
						{MOCK_ACTIVITY.map((item) => (
							<ActivityRow key={item.id} item={item} />
						))}
					</ul>
				</Card>

				<Card className="gap-3 p-5">
					<h3 className="font-bold font-heading">{t("org.quickActions")}</h3>
					<div className="grid gap-2">
						<Button variant="outline" className="justify-start">
							<UserPlus className="size-4" />
							{t("org.invite")}
						</Button>
						<Button variant="outline" className="justify-start">
							<CreditCard className="size-4" />
							{t("org.billing")}
						</Button>
						<Button variant="outline" className="justify-start">
							<KeyRound className="size-4" />
							{t("org.createKey")}
						</Button>
						<Button variant="outline" className="justify-start">
							<MessageSquare className="size-4" />
							{t("org.teamChat")}
						</Button>
					</div>
				</Card>
			</div>
		</div>
	);
}

function ActivityRow({ item }: { item: MockActivity }) {
	const t = useTranslations("orgConcept");
	const text =
		item.kind === "keyCreated"
			? t("org.activityItems.keyCreated", {
					actor: item.actor,
					name: item.detail,
				})
			: item.kind === "planChanged"
				? t("org.activityItems.planChanged", {
						actor: item.actor,
						plan: item.detail,
					})
				: item.kind === "roleChanged"
					? t("org.activityItems.roleChanged", {
							actor: item.actor,
							target: item.detail,
						})
					: t("org.activityItems.memberJoined", { actor: item.actor });
	const ago =
		item.minutesAgo < 60
			? t("ago.minutes", { count: item.minutesAgo })
			: item.minutesAgo < 1_440
				? t("ago.hours", { count: Math.round(item.minutesAgo / 60) })
				: t("ago.days", { count: Math.round(item.minutesAgo / 1_440) });
	return (
		<li className="space-y-0.5 text-sm">
			<p>{text}</p>
			<p className="text-muted-foreground text-xs">{ago}</p>
		</li>
	);
}
