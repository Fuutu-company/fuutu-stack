import { apiConfig } from "@fuutu/api/config";
import type { UserWithRole } from "@fuutu/auth/types";
import { config } from "@fuutu/config";
import { listMembershipsForUser } from "@fuutu/db";
import { orgCan, PERMISSIONS, toSystemRole } from "@fuutu/rbac";
import { requireAuth } from "@/lib/auth-server";
import { ApiKeyList } from "@/modules/app/api-keys/components/api-key-list";

export default async function UserApiKeysPage() {
	const session = await requireAuth();
	// UI convenience only; apiKeys.create re-checks membership and permission.
	const memberships =
		config.features.organizationsMode === "off"
			? []
			: await listMembershipsForUser(session.user.id);
	const orgs = memberships
		.filter((m) => orgCan(m.role, PERMISSIONS.API_KEY.CREATE))
		.map(({ id, name }) => ({ id, name }));
	// Plan-gated scopes: personal keys have no plan, org keys are created in the org settings.
	const plansGateScopes =
		Object.keys(apiConfig.apiKeyCreateScopeFeatures).length > 0;
	const isSystemAdmin =
		toSystemRole((session.user as UserWithRole).role) === "admin";

	return (
		<div className="mx-auto max-w-4xl space-y-6">
			<ApiKeyList
				orgs={orgs}
				isSystemAdmin={isSystemAdmin}
				canCreate={!plansGateScopes}
			/>
		</div>
	);
}
