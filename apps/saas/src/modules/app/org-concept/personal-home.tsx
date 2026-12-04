"use client";

import { AreaIcon, Badge, Button, Card } from "@fuutu/ui";
import {
	Building2,
	CircleCheck,
	CircleDashed,
	Mail,
	MessageSquare,
	Monitor,
	Plus,
	ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import {
	MOCK_INVITATIONS,
	MOCK_USER,
	type MockOrg,
	type MockPlan,
} from "./mock-data";
import { OrgAvatar } from "./org-avatar";

/**
 * Concept Part C, personal home: "Personal = me" — my organizations with
 * plan + role, invitations, account security, the own AI chat. No team KPIs.
 */
export function PersonalHome({
	orgs,
	orgLimit,
	userPlan,
	onOpenOrg,
	onCreate,
}: {
	orgs: MockOrg[];
	orgLimit: number | "unlimited";
	userPlan: MockPlan;
	onOpenOrg: (orgId: string) => void;
	onCreate: () => void;
}) {
	const t = useTranslations("orgConcept");
	const [invitations, setInvitations] = useState(MOCK_INVITATIONS);
	const planName = t(`plans.${userPlan}`);
	const security = [
		{ key: "emailVerified", done: MOCK_USER.emailVerified, icon: <Mail /> },
		{ key: "twoFactor", done: MOCK_USER.twoFactor, icon: <ShieldCheck /> },
		{ key: "passkey", done: MOCK_USER.passkey, icon: <ShieldCheck /> },
	] as const;
	const doneCount = security.filter((item) => item.done).length;

	return (
		<div className="space-y-6">
			<div className="space-y-1">
				<h2 className="font-extrabold font-heading text-3xl tracking-heading">
					{t("personal.heading", { name: MOCK_USER.firstName })}
				</h2>
				<p className="text-muted-foreground text-sm">{t("personal.scope")}</p>
			</div>

			<section className="space-y-3" aria-labelledby="oc-my-orgs">
				<div className="flex flex-wrap items-baseline justify-between gap-2">
					<h3 id="oc-my-orgs" className="font-bold font-heading">
						{t("personal.myOrgs")}
					</h3>
					<p className="text-muted-foreground text-xs">
						{orgLimit === "unlimited"
							? t("personal.limitUnlimited", {
									used: orgs.length,
									plan: planName,
								})
							: t("personal.limit", {
									used: orgs.length,
									max: orgLimit,
									plan: planName,
								})}
					</p>
				</div>
				{orgs.length === 0 ? (
					<Card className="items-center gap-3 p-8 text-center">
						<AreaIcon area="users">
							<Building2 />
						</AreaIcon>
						<p className="font-bold font-heading">{t("personal.emptyTitle")}</p>
						<p className="max-w-sm text-muted-foreground text-sm">
							{t("personal.emptyDescription")}
						</p>
						<Button onClick={onCreate}>
							<Plus className="size-4" />
							{t("switcher.createFirst")}
						</Button>
					</Card>
				) : (
					<div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
						{orgs.map((org) => (
							<Card key={org.id} className="gap-4 p-5">
								<div className="flex items-center gap-3">
									<OrgAvatar name={org.name} logo={org.logo} size="md" />
									<div className="min-w-0 flex-1">
										<p className="truncate font-bold">{org.name}</p>
										<p className="truncate text-muted-foreground text-xs">
											{t("personal.members", { count: org.members })}
										</p>
									</div>
								</div>
								<div className="flex flex-wrap items-center gap-2">
									<Badge variant="secondary">{t(`plans.${org.plan}`)}</Badge>
									<Badge variant="outline">{t(`roles.${org.role}`)}</Badge>
									<Button
										size="sm"
										variant="outline"
										className="ml-auto"
										onClick={() => onOpenOrg(org.id)}
									>
										{t("personal.open")}
									</Button>
								</div>
							</Card>
						))}
						<Card className="items-center justify-center gap-2 p-5">
							<Button variant="ghost" onClick={onCreate}>
								<Plus className="size-4" />
								{t("personal.newOrg")}
							</Button>
						</Card>
					</div>
				)}
			</section>

			<div className="grid gap-4 lg:grid-cols-3">
				<Card className="gap-3 p-5">
					<h3 className="font-bold font-heading">
						{t("personal.invitations")}
					</h3>
					{invitations.length === 0 ? (
						<p className="text-muted-foreground text-sm">
							{t("personal.noInvitations")}
						</p>
					) : (
						<ul className="space-y-3">
							{invitations.map((inv) => (
								<li key={inv.id} className="space-y-2">
									<div className="flex items-center gap-3">
										<OrgAvatar
											name={inv.organizationName}
											logo={null}
											size="sm"
										/>
										<div className="min-w-0">
											<p className="truncate font-semibold text-sm">
												{inv.organizationName}
											</p>
											<p className="truncate text-muted-foreground text-xs">
												{t("personal.invitedBy", {
													name: inv.invitedBy,
													role: t(`roles.${inv.role}`),
												})}
											</p>
										</div>
									</div>
									<div className="flex gap-2">
										<Button
											size="sm"
											onClick={() =>
												setInvitations((list) =>
													list.filter((i) => i.id !== inv.id),
												)
											}
										>
											{t("personal.accept")}
										</Button>
										<Button
											size="sm"
											variant="outline"
											onClick={() =>
												setInvitations((list) =>
													list.filter((i) => i.id !== inv.id),
												)
											}
										>
											{t("personal.decline")}
										</Button>
									</div>
								</li>
							))}
						</ul>
					)}
				</Card>

				<Card className="gap-3 p-5">
					<div className="flex items-baseline justify-between gap-2">
						<h3 className="font-bold font-heading">{t("personal.security")}</h3>
						<span className="text-muted-foreground text-xs">
							{t("personal.securityScore", {
								done: doneCount,
								total: security.length,
							})}
						</span>
					</div>
					<ul className="space-y-2">
						{security.map((item) => (
							<SecurityRow
								key={item.key}
								icon={item.icon}
								label={t(`personal.${item.key}`)}
								done={item.done}
							/>
						))}
						<li className="flex items-center gap-2 text-sm">
							<Monitor className="size-4 text-muted-foreground" />
							<span className="flex-1">
								{t("personal.sessions", { count: MOCK_USER.sessions })}
							</span>
						</li>
					</ul>
				</Card>

				<Card className="gap-3 p-5">
					<div className="flex items-center gap-3">
						<AreaIcon area="ai">
							<MessageSquare />
						</AreaIcon>
						<h3 className="font-bold font-heading">{t("personal.chat")}</h3>
					</div>
					<p className="text-muted-foreground text-sm">
						{t("personal.chatDescription")}
					</p>
					<Button variant="outline" size="sm" className="mt-auto w-fit">
						{t("personal.openChat")}
					</Button>
				</Card>
			</div>
		</div>
	);
}

function SecurityRow({
	icon,
	label,
	done,
}: {
	icon: ReactNode;
	label: string;
	done: boolean;
}) {
	const t = useTranslations("orgConcept");
	return (
		<li className="flex items-center gap-2 text-sm">
			<span className="text-muted-foreground [&>svg]:size-4" aria-hidden="true">
				{icon}
			</span>
			<span className="flex-1">{label}</span>
			{done ? (
				<span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
					<CircleCheck className="size-4" />
					{t("personal.done")}
				</span>
			) : (
				<Button size="xs" variant="outline">
					<CircleDashed className="size-3" />
					{t("personal.todo")}
				</Button>
			)}
		</li>
	);
}
