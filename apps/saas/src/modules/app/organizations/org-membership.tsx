import { paymentsConfig } from "@fuutu/payments/config";
import { orgCan, toOrgRole } from "@fuutu/rbac";
import { Badge, Card, CardContent, PageHeader } from "@fuutu/ui";
import { getTranslations } from "next-intl/server";
import { ApiKeyList } from "@/modules/app/api-keys/components/api-key-list";
import { MyOrgCreditsCard } from "@/modules/app/credits/my-org-credits-card";
import { LeaveOrganizationCard } from "./leave-organization-card";
import {
	canSeeOrgSettingsSection,
	orgSettingsSectionHref,
} from "./settings-sections";

interface OrgMembershipProps {
	slug: string;
	organizationId: string;
	orgName: string;
	/** Raw Better Auth member role (kit or app role). */
	role: string;
	userId: string;
	isSystemAdmin: boolean;
}

const KIT_ROLE_KEYS = {
	owner: "roleOwner",
	admin: "roleAdmin",
	member: "roleMember",
} as const;

/**
 * "My membership" — what concerns the viewer in this org (every member
 * sees it): their role, and in later sections their API keys, credits
 * and leaving. The org's own settings are for the roles that hold the
 * section permissions (settings-sections.ts).
 */
export async function OrgMembership({
	slug,
	organizationId,
	orgName,
	role,
	userId,
	isSystemAdmin,
}: OrgMembershipProps) {
	const t = await getTranslations("organizations.settings");
	const kitRole = role.split(",").map((part) => part.trim());
	const known = (["owner", "admin", "member"] as const).find((r) =>
		kitRole.includes(r),
	);
	const roleLabel = known ? t(KIT_ROLE_KEYS[known]) : role;
	const manages = toOrgRole(role) !== "member";
	const can = (permission: Parameters<typeof orgCan>[1]) =>
		orgCan(role, permission);

	return (
		<div className="motion-reveal space-y-6">
			<PageHeader variant="compact" title={t("membership.title")} />
			<Card className="py-0" data-testid="membership-role">
				<CardContent className="space-y-2 p-6 md:p-8">
					<div className="flex items-center justify-between gap-4">
						<h2 className="font-bold font-heading text-lg tracking-heading">
							{t("membership.roleTitle")}
						</h2>
						<Badge variant="secondary">{roleLabel}</Badge>
					</div>
					<p className="text-muted-foreground text-sm">
						{t("membership.description", { org: orgName })}
					</p>
					<p className="text-muted-foreground text-sm">
						{manages ? t("membership.roleManages") : t("membership.roleMember")}
					</p>
				</CardContent>
			</Card>
			{paymentsConfig.creditsEnabled && (
				<MyOrgCreditsCard organizationId={organizationId} userId={userId} />
			)}
			{/* Keys this member created for the org — they act with the
			    member's own role and are revoked when they leave. */}
			<ApiKeyList
				slug={slug}
				variant="section"
				id="my-api-keys"
				mine
				isSystemAdmin={isSystemAdmin}
				title={t("membership.apiKeysTitle")}
				description={t("membership.apiKeysDescription", { org: orgName })}
				manageHref={
					canSeeOrgSettingsSection("apiKeys", can)
						? orgSettingsSectionHref(slug, "apiKeys")
						: undefined
				}
			/>
			<LeaveOrganizationCard
				slug={slug}
				organizationId={organizationId}
				orgName={orgName}
			/>
		</div>
	);
}
