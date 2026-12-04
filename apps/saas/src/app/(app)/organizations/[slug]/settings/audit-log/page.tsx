import { auth } from "@fuutu/auth";
import {
	countAuditLogsByOrg,
	findAuditLogsByOrg,
	getOrganizationBySlug,
} from "@fuutu/db";
import { orgAuditVisibleDays } from "@fuutu/logs";
import { getOrgEntitlement } from "@fuutu/payments";
import {
	hasOrgPermission,
	ORG_POLICY,
	OrgAccessControl,
	PERMISSIONS,
	toOrgRole,
} from "@fuutu/rbac";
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
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getSession } from "@/lib/auth-server";
import type { AuditLogActionFilter } from "@/modules/app/audit-log/components/audit-log-filters";
import { OrgAuditLogList } from "@/modules/app/audit-log/components/org-audit-log-list";

const PAGE_SIZE = 20;

// Org audit log is gated by policy permission (admin+ in ORG_POLICY),
// not bare membership — mirrors the API-side enforcement model.
const orgAC = new OrgAccessControl(ORG_POLICY);

interface Props {
	params: Promise<{ slug: string }>;
	searchParams: Promise<{ filter?: string; page?: string }>;
}

export default async function OrgAuditLogPage({ params, searchParams }: Props) {
	const { slug } = await params;
	const { filter: filterParam, page: pageParam } = await searchParams;

	const t = await getTranslations("organizations");
	const tAdmin = await getTranslations("admin");
	const tCommon = await getTranslations("common");

	const session = await getSession();
	if (!session) {
		redirect("/auth/sign-in");
	}

	const org = await getOrganizationBySlug(slug);
	if (!org) {
		redirect("/organizations");
	}

	const fullOrg = await auth.api.getFullOrganization({
		query: { organizationId: org.id },
		headers: await headers(),
	});
	const member = fullOrg?.members?.find(
		(m: { userId: string; role: string }) => m.userId === session.user.id,
	);
	if (
		!member ||
		!hasOrgPermission(orgAC, toOrgRole(member.role), PERMISSIONS.AUDIT_LOG.VIEW)
	) {
		redirect("/organizations");
	}

	const filter: AuditLogActionFilter =
		filterParam === "member" ||
		filterParam === "billing" ||
		filterParam === "settings" ||
		filterParam === "auth"
			? filterParam
			: "all";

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
	const since =
		visibleDays === null
			? undefined
			: new Date(Date.now() - visibleDays * 24 * 60 * 60 * 1000);

	const page = Math.max(1, Number(pageParam) || 1);
	const action = filter === "all" ? undefined : filter;

	const [items, total] = await Promise.all([
		findAuditLogsByOrg(org.id, {
			action,
			since,
			take: PAGE_SIZE,
			skip: (page - 1) * PAGE_SIZE,
		}),
		countAuditLogsByOrg(org.id, { action, since }),
	]);

	return (
		<div className="mx-auto max-w-4xl">
			<OrgAuditLogList
				slug={slug}
				logs={items}
				total={total}
				page={page}
				pageSize={PAGE_SIZE}
				filter={filter}
				labels={{
					title: t("settings.auditLog.title"),
					retentionNote:
						visibleDays === null
							? undefined
							: t("settings.auditLog.retentionNote", { days: visibleDays }),
					empty: tAdmin("auditLogs.empty"),
					colTime: tAdmin("auditLogs.col.time"),
					colAction: tAdmin("auditLogs.col.action"),
					colUser: tAdmin("auditLogs.col.user"),
					colIp: tAdmin("auditLogs.col.ip"),
					pageLabel: tAdmin("auditLogs.page", { page, total }),
					prev: tAdmin("auditLogs.prev"),
					next: tAdmin("auditLogs.next"),
					notAvailable: tCommon("notAvailable"),
				}}
			/>
		</div>
	);
}
