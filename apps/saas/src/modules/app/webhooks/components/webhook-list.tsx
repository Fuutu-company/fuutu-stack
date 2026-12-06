"use client";

import { createLogger } from "@fuutu/logs";
import {
	hasOrgPermission,
	ORG_POLICY,
	OrgAccessControl,
	PERMISSIONS,
	toOrgRole,
} from "@fuutu/rbac";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AreaIcon,
	Badge,
	Button,
	Card,
	CardContent,
	PageHeader,
	SecretRevealDialog,
} from "@fuutu/ui";
import { useQuery } from "@tanstack/react-query";
import { Trash2, Webhook } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { planGateMessage } from "@/lib/api-error";
import { WebhooksContentSkeleton } from "@/modules/app/components/route-skeletons";
import { useFullOrganization } from "@/modules/app/organizations/use-full-organization";
import { useOrgRole } from "@/modules/app/organizations/use-org-role";
import { orpc } from "@/utils/orpc";
import { WebhookCreateDialog } from "./webhook-create-dialog";
import { WebhookDeliveries } from "./webhook-deliveries";
import { WebhookEditDialog } from "./webhook-edit-dialog";

type FullOrg = {
	id: string;
	name: string;
	slug: string;
};

type CreatedWebhook = {
	id: string;
	url: string;
	events: string[];
	secret: string;
	isActive: boolean;
	createdAt: Date;
};

const log = createLogger({ scope: "webhooks" });

const ac = new OrgAccessControl(ORG_POLICY);

export function WebhookList({ slug }: { slug: string }) {
	const t = useTranslations("webhooks");
	const tRoot = useTranslations();
	const tCommon = useTranslations("common");
	// Better Auth's getFullOrganization() returns a superset of FullOrg — narrowing is safe.
	const org = (useFullOrganization(slug).data ?? null) as FullOrg | null;
	const role = useOrgRole(slug);
	const canCreate = role
		? hasOrgPermission(ac, toOrgRole(role), PERMISSIONS.WEBHOOK.CREATE)
		: false;
	const canUpdate = role
		? hasOrgPermission(ac, toOrgRole(role), PERMISSIONS.WEBHOOK.UPDATE)
		: false;
	const canDelete = role
		? hasOrgPermission(ac, toOrgRole(role), PERMISSIONS.WEBHOOK.DELETE)
		: false;
	const [secretWebhook, setSecretWebhook] = useState<CreatedWebhook | null>(
		null,
	);
	const [deleteId, setDeleteId] = useState<string | null>(null);
	const [deleting, setDeleting] = useState(false);

	const query = useQuery(
		orpc.webhooks.list.queryOptions({
			input: { organizationId: org?.id ?? "" },
			enabled: org !== null,
		}),
	);

	const items = query.data?.items ?? [];

	async function deleteWebhook() {
		if (!deleteId || !org) return;
		setDeleting(true);
		try {
			await orpc.webhooks.delete.call({
				id: deleteId,
				organizationId: org.id,
			});
			setDeleteId(null);
			void query.refetch();
		} catch (e) {
			log.error("webhook deletion failed", { err: e });
			toast.error(planGateMessage(e, tRoot, "webhooks.deleteError"));
		} finally {
			setDeleting(false);
		}
	}

	return (
		<div className="space-y-6">
			<PageHeader
				variant="compact"
				title={t("title")}
				actions={
					org &&
					canCreate && (
						<WebhookCreateDialog
							organizationId={org.id}
							onCreated={(webhook) => {
								setSecretWebhook(webhook);
								void query.refetch();
							}}
						/>
					)
				}
			/>

			{!org || query.isLoading ? (
				<WebhooksContentSkeleton />
			) : query.isError ? (
				<p className="motion-reveal text-destructive text-sm">{t("failed")}</p>
			) : items.length === 0 ? (
				<Card className="motion-reveal py-0">
					<CardContent className="flex flex-col items-center justify-center gap-3 p-12 text-center">
						<AreaIcon area="api">
							<Webhook />
						</AreaIcon>
						<p className="font-bold font-heading">{t("empty")}</p>
						<p className="text-muted-foreground text-sm">
							{t("emptyDescription")}
						</p>
						{org && canCreate && (
							<WebhookCreateDialog
								organizationId={org.id}
								onCreated={(webhook) => {
									setSecretWebhook(webhook);
									void query.refetch();
								}}
							/>
						)}
					</CardContent>
				</Card>
			) : (
				<div className="motion-reveal space-y-4">
					{items.map((webhook) => (
						<Card key={webhook.id} className="py-0">
							<CardContent className="space-y-3 p-6">
								<div className="flex items-start justify-between gap-4">
									<div className="space-y-1">
										<p className="font-mono text-sm">{webhook.url}</p>
										<div className="flex flex-wrap gap-1">
											{webhook.events.map((event) => (
												<Badge
													key={event}
													variant="secondary"
													className="text-xs"
												>
													{t(`events.${event}`)}
												</Badge>
											))}
										</div>
										<p className="text-muted-foreground text-xs">
											{t("col.active")}: {webhook.isActive ? t("yes") : t("no")}
										</p>
									</div>
									<div className="flex items-center gap-1">
										{canUpdate && (
											<WebhookEditDialog
												webhook={webhook}
												organizationId={org.id}
												onUpdated={() => void query.refetch()}
											/>
										)}
										{canDelete && (
											<Button
												variant="ghost"
												size="sm"
												aria-label={t("deleteAria")}
												onClick={() => setDeleteId(webhook.id)}
											>
												<Trash2 className="size-4" />
											</Button>
										)}
									</div>
								</div>
								<WebhookDeliveries
									webhookId={webhook.id}
									organizationId={org.id}
								/>
							</CardContent>
						</Card>
					))}
				</div>
			)}

			{/* Secret dialog — shown once after creation */}
			<SecretRevealDialog
				open={secretWebhook !== null}
				secret={secretWebhook?.secret ?? null}
				onClose={() => setSecretWebhook(null)}
				title={t("secretDialog.title")}
				description={t("secretDialog.description")}
				labels={{
					copy: t("secretDialog.copy"),
					copied: t("secretDialog.copied"),
					copyFailed: t("secretDialog.copyFailed"),
					done: t("secretDialog.done"),
					close: tCommon("close"),
				}}
			/>

			{/* Delete confirmation */}
			<AlertDialog
				open={deleteId !== null}
				onOpenChange={(v) => {
					if (!v) setDeleteId(null);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("deleteDialog.title")}</AlertDialogTitle>
						<AlertDialogDescription>
							{t("deleteDialog.description")}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
						<AlertDialogAction
							onClick={deleteWebhook}
							status={deleting ? "pending" : "idle"}
							variant="destructive"
						>
							{t("deleteDialog.confirm")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
