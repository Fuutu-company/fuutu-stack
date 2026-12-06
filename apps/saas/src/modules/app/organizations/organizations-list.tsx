"use client";

import { createLogger } from "@fuutu/logs";
import {
	Alert,
	AlertDescription,
	AlertTitle,
	AreaIcon,
	Button,
	Card,
	CardContent,
	PageHeader,
} from "@fuutu/ui";
import { Building2, CircleAlert, Plus } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { OrganizationsContentSkeleton } from "@/modules/app/components/route-skeletons";
import { VerifyEmailForInvitations } from "@/modules/auth/components/verify-email-for-invitations";
import { orpc } from "@/utils/orpc";
import { CreateOrganizationDialog } from "./create-organization-dialog";
import { LeaveOrganizationButton } from "./leave-organization-button";

const log = createLogger({ scope: "organizations-list" });

type Org = {
	id: string;
	name: string;
	slug: string;
	logo?: string | null;
};

type PendingInvitation = {
	id: string;
	organizationName: string;
	role: string;
};

export function OrganizationsList({
	pendingInvitations: invitations,
	canCreateOrg,
	orgLimit,
	emailVerified,
	userEmail,
}: {
	pendingInvitations: PendingInvitation[];
	canCreateOrg: boolean;
	/** Set when the user owns as many orgs as their plan allows. */
	orgLimit?: { owned: number };
	/** Unverified: invitations stay hidden until the email is verified. */
	emailVerified: boolean;
	userEmail: string;
}) {
	const t = useTranslations();
	const [orgs, setOrgs] = useState<Org[]>([]);
	const [loading, setLoading] = useState(true);
	const [creating, setCreating] = useState(false);
	const [leaveError, setLeaveError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const res = await orpc.organizations.list.call({});
			setOrgs(res.items);
		} catch (e) {
			log.error("failed to load organizations", { err: e });
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	return (
		<div className="space-y-6">
			<PageHeader
				variant="compact"
				title={t("organizations.list.title")}
				actions={
					canCreateOrg && (
						<Button
							onClick={() => setCreating(true)}
							disabled={Boolean(orgLimit)}
							aria-describedby={orgLimit ? "org-limit-notice" : undefined}
						>
							<Plus className="size-4" />
							{t("organizations.list.create")}
						</Button>
					)
				}
			/>

			{canCreateOrg && orgLimit && (
				<Alert id="org-limit-notice" data-testid="org-limit-notice">
					<CircleAlert />
					<AlertTitle>{t("organizations.list.limitReachedTitle")}</AlertTitle>
					<AlertDescription>
						{t("organizations.list.limitReached", { owned: orgLimit.owned })}
					</AlertDescription>
				</Alert>
			)}

			{!emailVerified && (
				<VerifyEmailForInvitations
					email={userEmail}
					callbackPath="/organizations"
				/>
			)}

			{invitations.length > 0 && (
				<Card className="py-0">
					<CardContent className="p-6">
						<h2 className="font-bold font-heading">
							{t("organizations.list.pendingInvitations")}
						</h2>
						<ul className="mt-3 divide-y overflow-hidden rounded-xl border">
							{invitations.map((inv) => (
								<li key={inv.id}>
									<Link
										href={`/auth/accept-invitation?id=${inv.id}`}
										className="flex items-center justify-between gap-4 p-3 transition-colors hover:bg-accent"
									>
										<span className="flex items-center gap-2 font-medium text-sm">
											<Building2 className="size-4 text-muted-foreground" />
											{inv.organizationName}
										</span>
										<span className="shrink-0 font-semibold text-sm underline underline-offset-4">
											{t("organizations.list.acceptInvitation")}
										</span>
									</Link>
								</li>
							))}
						</ul>
					</CardContent>
				</Card>
			)}

			{leaveError && (
				<Alert variant="destructive" data-testid="org-leave-error">
					<CircleAlert />
					<AlertDescription>{leaveError}</AlertDescription>
				</Alert>
			)}

			<CreateOrganizationDialog
				open={creating && !orgLimit}
				onOpenChange={setCreating}
			/>

			{loading ? (
				<OrganizationsContentSkeleton />
			) : orgs.length === 0 ? (
				<Card className="motion-reveal py-0">
					<CardContent className="p-10 text-center">
						<div className="mb-4 flex items-center justify-center">
							<Building2 className="size-6 text-muted-foreground" />
						</div>
						<h3 className="font-bold font-heading">
							{t("organizations.list.empty")}
						</h3>
						<p className="mx-auto mt-2 max-w-sm text-muted-foreground text-sm">
							{canCreateOrg
								? t("organizations.list.emptyDescription")
								: t("organizations.list.createDisabled")}
						</p>
						{canCreateOrg && !orgLimit && (
							<Button className="mt-4" onClick={() => setCreating(true)}>
								<Plus className="size-4" />
								{t("organizations.list.create")}
							</Button>
						)}
					</CardContent>
				</Card>
			) : (
				<div className="motion-reveal grid gap-4 md:grid-cols-2 lg:grid-cols-3">
					{orgs.map((org) => (
						<Card
							key={org.id}
							className="h-full flex-row items-center gap-3 p-5 transition-shadow has-[a:hover]:shadow-md"
							data-testid={`org-card-${org.slug}`}
						>
							<Link
								href={`/organizations/${org.slug}/dashboard`}
								className="flex min-w-0 flex-1 items-center gap-3 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
							>
								<AreaIcon area="users">
									<Building2 />
								</AreaIcon>
								<div className="min-w-0">
									<p className="truncate font-semibold">{org.name}</p>
									<p className="truncate text-muted-foreground text-xs">
										/{org.slug}
									</p>
								</div>
							</Link>
							<LeaveOrganizationButton
								org={org}
								onError={setLeaveError}
								onLeft={async () => {
									setLeaveError(null);
									await load();
								}}
							/>
						</Card>
					))}
				</div>
			)}
		</div>
	);
}
