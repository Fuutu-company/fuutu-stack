import { creatableApiKeyScopes } from "@fuutu/api/api-key-create-scopes";
import { apiConfig } from "@fuutu/api/config";
import type { UserWithRole } from "@fuutu/auth/types";
import { getOrgEntitlement } from "@fuutu/payments";
import { toSystemRole } from "@fuutu/rbac";
import {
	requireOrgMembership,
	requireOrgSettingsSection,
} from "@/lib/auth-server";
import { ApiKeyList } from "@/modules/app/api-keys/components/api-key-list";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function OrgApiKeysPage({ params }: Props) {
	const { slug } = await params;
	// The [slug] layout doesn't re-run on soft navigation.
	await requireOrgMembership(slug);
	const { session, org } = await requireOrgSettingsSection(slug, "apiKeys");
	const gated = Object.keys(apiConfig.apiKeyCreateScopeFeatures).length > 0;
	const onlyScopes = gated
		? creatableApiKeyScopes((await getOrgEntitlement(org.id)).features)
		: undefined;
	return (
		<div className="mx-auto max-w-4xl">
			<ApiKeyList
				slug={slug}
				isSystemAdmin={
					toSystemRole((session.user as UserWithRole).role) === "admin"
				}
				onlyScopes={onlyScopes}
			/>
		</div>
	);
}
