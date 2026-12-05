import type { UserWithRole } from "@fuutu/auth/types";
import { toSystemRole } from "@fuutu/rbac";
import { requireOrgSettingsSection } from "@/lib/auth-server";
import { OrgMembership } from "@/modules/app/organizations/org-membership";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function MembershipPage({ params }: Props) {
	const { slug } = await params;
	const { session, org, role } = await requireOrgSettingsSection(
		slug,
		"membership",
	);
	return (
		<div className="mx-auto max-w-4xl">
			<OrgMembership
				slug={slug}
				organizationId={org.id}
				orgName={org.name}
				role={role}
				userId={session.user.id}
				isSystemAdmin={
					toSystemRole((session.user as UserWithRole).role) === "admin"
				}
			/>
		</div>
	);
}
