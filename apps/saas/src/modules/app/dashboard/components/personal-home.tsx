"use client";

import { OrgMark } from "@app/components/org-mark";
import { CreateOrganizationDialog } from "@app/organizations/create-organization-dialog";
import { authConfig } from "@fuutu/auth/config";
import { config } from "@fuutu/config";
import type { PlanId } from "@fuutu/payments/config";
import {
	AreaIcon,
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
	Building2,
	CircleCheck,
	CircleDashed,
	KeyRound,
	Mail,
	MessageSquare,
	Monitor,
	Plus,
	ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { VerifyEmailForInvitations } from "@/modules/auth/components/verify-email-for-invitations";
import { orpc } from "@/utils/orpc";

export type PersonalHomeOrganization = {
	id: string;
	name: string;
	slug: string;
	logo: string | null;
	role: string;
	memberCount: number;
};

export type PersonalHomeInvitation = {
	id: string;
	organizationName: string;
	role: string;
};

export type PersonalHomeSecurity = {
	emailVerified: boolean;
	twoFactorEnabled: boolean;
	passkeys: number;
	activeSessions: number;
};

export interface PersonalHomeProps {
	firstName: string | null;
	userEmail: string;
	organizations: PersonalHomeOrganization[];
	invitations: PersonalHomeInvitation[];
	/** Unverified: invitations stay hidden until the email is verified. */
	emailVerified: boolean;
	security: PersonalHomeSecurity | null;
	/** The creation gate (`allowUserToCreateOrganization`) lets this user create. */
	canCreateOrg: boolean;
	/** Owned orgs vs the personal plan cap (`organizations.quota`). */
	quota: {
		owned: number;
		limit: number | "unlimited" | false;
		canCreate: boolean;
	} | null;
}

const ROLE_KEYS: Record<string, string> = {
	owner: "organizations.settings.roleOwner",
	admin: "organizations.settings.roleAdmin",
	member: "organizations.settings.roleMember",
};

/**
 * `/dashboard` with organizations on — "Personal = me": the user's
 * organizations (role, plan, members), pending invitations, account
 * security and the personal AI chat. Team numbers live on each org's
 * home. Replace it through `appSlots.dashboardMain`.
 */
export function PersonalHome({
	firstName,
	userEmail,
	organizations,
	invitations,
	emailVerified,
	security,
	canCreateOrg,
	quota,
}: PersonalHomeProps) {
	const t = useTranslations();
	const [creating, setCreating] = useState(false);
	const canCreateNow = canCreateOrg && quota?.canCreate !== false;

	const { data: orgPlans } = useQuery(
		orpc.payments.orgPlans.list.queryOptions({
			input: {},
			enabled: config.features.payments && organizations.length > 0,
		}),
	);
	const planByOrg = new Map<string, PlanId>(
		(orgPlans?.items ?? []).map((item) => [item.organizationId, item.planId]),
	);
	const planLabel = (orgId: string) => {
		const planId = planByOrg.get(orgId);
		return !planId || planId === "free"
			? t("dashboard.freePlan")
			: t(`payments.plans.${planId}.name`);
	};
	const roleLabel = (role: string) =>
		ROLE_KEYS[role] ? t(ROLE_KEYS[role]) : role;

	return (
		<div className="space-y-6" data-testid="personal-home">
			<PageHeader
				title={
					firstName
						? t("dashboard.greeting", { name: firstName })
						: t("dashboard.greetingNoName")
				}
				description={t("dashboard.personalHome.scope")}
			/>

			<section className="space-y-3" aria-labelledby="personal-home-orgs">
				<div className="flex flex-wrap items-baseline justify-between gap-2">
					<h2
						id="personal-home-orgs"
						className="font-bold font-heading text-lg tracking-heading"
					>
						{t("dashboard.personalHome.myOrgs")}
					</h2>
					{quota && typeof quota.limit === "number" && (
						<p
							className="text-muted-foreground text-sm"
							data-testid="personal-home-quota"
						>
							{t("dashboard.personalHome.quota", {
								owned: quota.owned,
								limit: quota.limit,
							})}
						</p>
					)}
				</div>
				{organizations.length === 0 ? (
					<Card className="items-center gap-3 px-6 py-10 text-center">
						<AreaIcon area="users">
							<Building2 />
						</AreaIcon>
						<h3 className="font-bold font-heading">
							{t("dashboard.personalHome.emptyTitle")}
						</h3>
						<p className="max-w-sm text-muted-foreground text-sm">
							{t(
								canCreateOrg
									? "dashboard.personalHome.emptyDescription"
									: "dashboard.personalHome.emptyDescriptionNoCreate",
							)}
						</p>
						{canCreateNow && (
							<Button onClick={() => setCreating(true)}>
								<Plus className="size-4" />
								{t("navigation.createFirstOrganization")}
							</Button>
						)}
					</Card>
				) : (
					<ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
						{organizations.map((org) => (
							<li key={org.id}>
								<Card className="h-full gap-4 p-5" data-testid="org-card">
									<div className="flex items-center gap-3">
										<OrgMark name={org.name} logo={org.logo} size="md" />
										<div className="min-w-0 flex-1">
											<p className="truncate font-bold">{org.name}</p>
											<p className="truncate text-muted-foreground text-xs">
												{t("dashboard.personalHome.members", {
													count: org.memberCount,
												})}
											</p>
										</div>
									</div>
									<div className="mt-auto flex flex-wrap items-center gap-2">
										<Badge variant="secondary">{planLabel(org.id)}</Badge>
										<Badge variant="outline">{roleLabel(org.role)}</Badge>
										<Button
											size="sm"
											variant="outline"
											className="ml-auto"
											asChild
										>
											<Link
												href={`/organizations/${encodeURIComponent(org.slug)}/dashboard`}
												aria-label={t("dashboard.personalHome.openOrg", {
													name: org.name,
												})}
											>
												{t("dashboard.personalHome.open")}
											</Link>
										</Button>
									</div>
								</Card>
							</li>
						))}
						{canCreateNow && (
							<li>
								<Card className="h-full items-center justify-center p-5">
									<Button variant="ghost" onClick={() => setCreating(true)}>
										<Plus className="size-4" />
										{t("dashboard.personalHome.newOrg")}
									</Button>
								</Card>
							</li>
						)}
					</ul>
				)}
			</section>

			<div className="grid gap-4 lg:grid-cols-3">
				<Card>
					<CardHeader>
						<CardTitle className="text-base">
							<h2>{t("dashboard.personalHome.invitations")}</h2>
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3">
						{!emailVerified ? (
							<VerifyEmailForInvitations
								email={userEmail}
								callbackPath="/dashboard"
							/>
						) : invitations.length === 0 ? (
							<p className="text-muted-foreground text-sm">
								{t("dashboard.personalHome.noInvitations")}
							</p>
						) : (
							<ul className="grid gap-2">
								{invitations.map((inv) => (
									<li
										key={inv.id}
										className="flex items-center gap-3 rounded-2xl bg-muted/60 p-2.5"
									>
										<OrgMark name={inv.organizationName} size="xs" />
										<div className="min-w-0 flex-1">
											<p className="truncate font-semibold text-sm">
												{inv.organizationName}
											</p>
											<p className="truncate text-muted-foreground text-xs">
												{t("dashboard.personalHome.invitedAs", {
													role: roleLabel(inv.role),
												})}
											</p>
										</div>
										<Button size="sm" asChild>
											<Link href={`/auth/accept-invitation?id=${inv.id}`}>
												{t("dashboard.personalHome.viewInvitation")}
											</Link>
										</Button>
									</li>
								))}
							</ul>
						)}
					</CardContent>
				</Card>

				{security && <SecurityCard security={security} />}

				{config.features.aiChat && (
					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-3 text-base">
								<AreaIcon area="ai">
									<MessageSquare />
								</AreaIcon>
								<h2>{t("dashboard.personalHome.chat")}</h2>
							</CardTitle>
						</CardHeader>
						<CardContent className="flex flex-1 flex-col gap-4">
							<p className="text-muted-foreground text-sm">
								{t("dashboard.personalHome.chatDescription")}
							</p>
							<Button
								variant="outline"
								size="sm"
								className="mt-auto w-fit"
								asChild
							>
								<Link href="/chat">{t("dashboard.personalHome.openChat")}</Link>
							</Button>
						</CardContent>
					</Card>
				)}
			</div>

			<CreateOrganizationDialog open={creating} onOpenChange={setCreating} />
		</div>
	);
}

function SecurityCard({ security }: { security: PersonalHomeSecurity }) {
	const t = useTranslations("dashboard.personalHome");
	const rows: { key: string; icon: ReactNode; label: string; done: boolean }[] =
		[
			{
				key: "email",
				icon: <Mail />,
				label: t("emailVerified"),
				done: security.emailVerified,
			},
			{
				key: "2fa",
				icon: <ShieldCheck />,
				label: t("twoFactor"),
				done: security.twoFactorEnabled,
			},
			{
				key: "passkeys",
				icon: <KeyRound />,
				label: t("passkeys", { count: security.passkeys }),
				done: security.passkeys > 0,
			},
		].filter(
			(row) =>
				(row.key !== "2fa" || authConfig.features.twoFactor) &&
				(row.key !== "passkeys" || authConfig.features.passkeys),
		);
	const done = rows.filter((row) => row.done).length;

	return (
		<Card data-testid="account-security">
			<CardHeader>
				<CardTitle className="text-base">
					<h2>{t("security")}</h2>
				</CardTitle>
				<CardAction className="text-muted-foreground text-xs">
					{t("securityDone", { done, total: rows.length })}
				</CardAction>
			</CardHeader>
			<CardContent className="flex flex-1 flex-col gap-4">
				<ul className="grid gap-2.5">
					{rows.map((row) => (
						<li key={row.key} className="flex items-center gap-2 text-sm">
							<span
								aria-hidden="true"
								className="text-muted-foreground [&>svg]:size-4"
							>
								{row.icon}
							</span>
							<span className="flex-1">{row.label}</span>
							<span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
								{row.done ? (
									<CircleCheck className="size-4" aria-hidden="true" />
								) : (
									<CircleDashed className="size-4" aria-hidden="true" />
								)}
								{row.done ? t("on") : t("off")}
							</span>
						</li>
					))}
					<li className="flex items-center gap-2 text-sm">
						<Monitor
							className="size-4 text-muted-foreground"
							aria-hidden="true"
						/>
						<span className="flex-1">
							{t("sessions", { count: security.activeSessions })}
						</span>
					</li>
				</ul>
				<Button variant="outline" size="sm" className="mt-auto w-fit" asChild>
					<Link href="/settings?tab=security">{t("manageSecurity")}</Link>
				</Button>
			</CardContent>
		</Card>
	);
}
