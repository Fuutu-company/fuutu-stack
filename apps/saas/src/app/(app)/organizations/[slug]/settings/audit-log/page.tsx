import { auth } from "@fuutu/auth";
import { auditConfig, orgAuditVisibleDays } from "@fuutu/logs";
import { getOrgEntitlement } from "@fuutu/payments";
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	PageHeader,
} from "@fuutu/ui";
import { Lock } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
	requireOrgMembership,
	requireOrgSettingsSection,
} from "@/lib/auth-server";
import { OrgAuditLog } from "@/modules/app/audit-log/components/org-audit-log";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function OrgAuditLogPage({ params }: Props) {
	const { slug } = await params;
	// The [slug] layout stays cached on a soft navigation (QA N10).
	await requireOrgMembership(slug);
	// Roles without the audit log go to the org home.
	const { org } = await requireOrgSettingsSection(slug, "auditLog");
	const t = await getTranslations("organizations");
	// Member names for the actor filter.
	const fullOrg = await auth.api.getFullOrganization({
		query: { organizationId: org.id },
		headers: await headers(),
	});

	// The plan decides whether the org sees its log and how far back
	// (`LIMITS[plan].auditLogDays`, "unlimited" capped by auditConfig).
	const { limits } = await getOrgEntitlement(org.id);
	const visibleDays = orgAuditVisibleDays(limits.auditLogDays);
	if (visibleDays === false) {
		return (
			<div className="mx-auto max-w-4xl space-y-6">
				<PageHeader variant="compact" title={t("settings.auditLog.title")} />
				<Alert data-testid="audit-log-upgrade">
					<Lock />
					<AlertTitle>{t("settings.auditLog.upgrade.title")}</AlertTitle>
					<AlertDescription className="space-y-3">
						<p>{t("settings.auditLog.upgrade.description")}</p>
						<Button asChild size="sm">
							<Link href={`/organizations/${slug}/settings/billing`}>
								{t("settings.auditLog.upgrade.cta")}
							</Link>
						</Button>
					</AlertDescription>
				</Alert>
			</div>
		);
	}
	return (
		<div className="mx-auto max-w-5xl">
			<OrgAuditLog
				organizationId={org.id}
				slug={slug}
				title={t("settings.auditLog.title")}
				retentionNote={
					visibleDays === null
						? undefined
						: t("settings.auditLog.retentionNote", { days: visibleDays })
				}
				members={(fullOrg?.members ?? []).map(
					(m: {
						userId: string;
						user?: { name?: string | null; email?: string };
					}) => ({
						userId: m.userId,
						name: m.user?.name || m.user?.email || m.userId,
					}),
				)}
				showIp={auditConfig.privacy.org.showIp}
			/>
		</div>
	);
}
