"use client";

import { authClient } from "@fuutu/auth/client";
import { createLogger } from "@fuutu/logs";
import {
	hasOrgPermission,
	ORG_POLICY,
	OrgAccessControl,
	PERMISSIONS,
	toOrgRole,
} from "@fuutu/rbac";
import {
	Button,
	Card,
	CardContent,
	Field,
	FieldGroup,
	FieldLabel,
	Input,
	PageHeader,
	useButtonStatus,
} from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { planGateMessage } from "@/lib/api-error";
import { OrgGeneralSkeleton } from "@/modules/app/components/route-skeletons";
import { orpc } from "@/utils/orpc";
import { OrgLogoUpload } from "./components/org-logo-upload";
import {
	useFullOrganization,
	useInvalidateOrganization,
} from "./use-full-organization";

const log = createLogger({ scope: "org-settings" });

const ac = new OrgAccessControl(ORG_POLICY);

type Member = {
	id: string;
	userId: string;
	role: string;
};

type FullOrg = {
	id: string;
	name: string;
	slug: string;
	members?: Member[];
};

export function OrgSettingsGeneral({ slug }: { slug: string }) {
	const t = useTranslations();
	const { data: session } = authClient.useSession();
	const orgQuery = useFullOrganization(slug);
	const invalidateOrganization = useInvalidateOrganization();
	// Better Auth's getFullOrganization() returns a superset of FullOrg — narrowing is safe.
	const org = (orgQuery.data ?? null) as FullOrg | null;
	const loading = orgQuery.isPending;
	const [name, setName] = useState("");
	const [saving, setSaving] = useState(false);
	const [status, setStatus] = useState<string | null>(null);
	const saveStatus = useButtonStatus(saving, status === t("common.success"));

	const currentUserId = session?.user?.id;
	const currentUserRole = org?.members?.find(
		(m) => m.userId === currentUserId,
	)?.role;
	const canEdit = currentUserRole
		? hasOrgPermission(
				ac,
				toOrgRole(currentUserRole),
				PERMISSIONS.ORGANIZATION.UPDATE,
			)
		: false;

	const orgName = org?.name;
	useEffect(() => {
		if (orgName !== undefined) setName(orgName);
	}, [orgName]);

	async function rename(e: React.FormEvent) {
		e.preventDefault();
		if (!org) return;
		setSaving(true);
		setStatus(null);
		try {
			await orpc.organizations.update.call({ organizationId: org.id, name });
			setStatus(t("common.success"));
			await invalidateOrganization(slug);
		} catch (error) {
			log.error("organization rename failed", { err: error });
			const message = planGateMessage(
				error,
				t,
				"organizations.settings.failed",
			);
			setStatus(message);
			toast.error(message);
		} finally {
			setSaving(false);
		}
	}

	if (loading) {
		return (
			<div className="space-y-6" aria-busy="true">
				<OrgGeneralSkeleton />
			</div>
		);
	}
	if (!org) {
		return <p className="text-muted-foreground text-sm">{t("common.error")}</p>;
	}

	return (
		<div className="motion-reveal space-y-6">
			<PageHeader
				variant="compact"
				title={t("organizations.settings.general")}
			/>

			<OrgLogoUpload slug={slug} />

			<Card className="py-0">
				<CardContent className="p-6 md:p-8">
					<form onSubmit={rename} className="space-y-5">
						<div>
							<h3 className="font-bold font-heading text-lg tracking-heading">
								{t("organizations.settings.general")}
							</h3>
							<p className="text-muted-foreground text-sm">
								{t("organizations.settings.generalDescription")}
							</p>
						</div>
						<FieldGroup>
							<Field>
								<FieldLabel htmlFor="org-rename">
									{t("organizations.settings.name")}
								</FieldLabel>
								<Input
									id="org-rename"
									value={name}
									onChange={(e) => setName(e.target.value)}
									required
									disabled={!canEdit}
								/>
							</Field>
						</FieldGroup>
						{canEdit && (
							<div className="flex items-center gap-3">
								<Button
									type="submit"
									status={saveStatus}
									pendingLabel={t("common.saving")}
									disabled={!saving && !name.trim()}
								>
									{t("common.save")}
								</Button>
								{status && (
									<span className="text-muted-foreground text-sm">
										{status}
									</span>
								)}
							</div>
						)}
					</form>
				</CardContent>
			</Card>
		</div>
	);
}
