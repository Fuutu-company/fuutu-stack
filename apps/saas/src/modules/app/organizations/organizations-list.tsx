"use client";

import { authClient } from "@fuutu/auth/client";
import { createLogger } from "@fuutu/logs";
import {
	Alert,
	AlertDescription,
	AlertTitle,
	AreaIcon,
	Button,
	Card,
	CardContent,
	Field,
	FieldGroup,
	FieldLabel,
	Input,
	PageHeader,
} from "@fuutu/ui";
import { slugify } from "@fuutu/utils";
import { Building2, CircleAlert, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { isOrganizationLimitError, planGateMessage } from "@/lib/api-error";
import { VerifyEmailForInvitations } from "@/modules/auth/components/verify-email-for-invitations";
import { orpc } from "@/utils/orpc";
import { syncOrganizationState } from "./sync-organization-state";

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
	const router = useRouter();
	const [orgs, setOrgs] = useState<Org[]>([]);
	const [loading, setLoading] = useState(true);
	const [creating, setCreating] = useState(false);
	const [name, setName] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(false);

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

	async function create(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		setIsLoading(true);
		const slug = slugify(name);
		try {
			const slugRes = await authClient.organization.checkSlug({ slug });
			if (slugRes.error || slugRes.data?.status === false) {
				setError(t("organizations.list.slugTaken"));
				return;
			}
			const created = await orpc.organizations.create.call({ name, slug });
			setName("");
			setCreating(false);
			// Switcher + session learn about the new (active) org without a
			// reload, then the user lands in it.
			await Promise.all([load(), syncOrganizationState()]);
			router.push(
				`/organizations/${encodeURIComponent(created?.slug ?? slug)}/dashboard`,
			);
		} catch (e) {
			log.error("organization create failed", { err: e });
			if (isOrganizationLimitError(e)) {
				// Reached in another tab meanwhile — re-render with the notice.
				setError(t("organizations.list.limitReachedTitle"));
				router.refresh();
				return;
			}
			setError(planGateMessage(e, t, "organizations.list.failed"));
		} finally {
			setIsLoading(false);
		}
	}

	return (
		<div className="space-y-6">
			<PageHeader
				variant="compact"
				title={t("organizations.list.title")}
				actions={
					canCreateOrg && (
						<Button
							onClick={() => setCreating((v) => !v)}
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

			{creating && !orgLimit && (
				<Card className="py-0">
					<CardContent className="p-6">
						<form onSubmit={create}>
							<FieldGroup>
								<Field>
									<FieldLabel htmlFor="org-name">
										{t("organizations.list.name")}
									</FieldLabel>
									<Input
										id="org-name"
										value={name}
										onChange={(e) => setName(e.target.value)}
										placeholder={t("organizations.list.namePlaceholder")}
										required
									/>
								</Field>
								{error && (
									<div className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">
										{error}
									</div>
								)}
								<div className="flex gap-3">
									<Button type="submit" disabled={isLoading || !name.trim()}>
										{isLoading
											? t("organizations.list.submitting")
											: t("organizations.list.submit")}
									</Button>
									<Button
										type="button"
										variant="outline"
										onClick={() => setCreating(false)}
									>
										{t("common.cancel")}
									</Button>
								</div>
							</FieldGroup>
						</form>
					</CardContent>
				</Card>
			)}

			{loading ? (
				<p className="text-muted-foreground text-sm">{t("common.loading")}</p>
			) : orgs.length === 0 ? (
				<Card className="py-0">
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
					</CardContent>
				</Card>
			) : (
				<div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
					{orgs.map((org) => (
						<Link
							key={org.id}
							href={`/organizations/${org.slug}`}
							className="group rounded-2xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
						>
							<Card className="h-full flex-row items-center gap-3 p-5 transition-shadow group-hover:shadow-md">
								<AreaIcon area="users">
									<Building2 />
								</AreaIcon>
								<div className="min-w-0">
									<p className="truncate font-semibold">{org.name}</p>
									<p className="truncate text-muted-foreground text-xs">
										/{org.slug}
									</p>
								</div>
							</Card>
						</Link>
					))}
				</div>
			)}
		</div>
	);
}
