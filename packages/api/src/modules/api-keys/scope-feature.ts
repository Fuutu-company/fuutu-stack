import { env } from "@fuutu/env/saas";
import { getOrgEntitlement } from "@fuutu/payments";
import { ORPCError } from "@orpc/server";
import { missingCreateScopeFeature } from "../../api-key-create-scopes";
import { apiConfig } from "../../config";

export type MissingScopeFeature = { feature: string; upgradeUrl: string };

/** The scope's missing feature (→ 402), or `null`. A personal key has no entitlement, so a gated scope fails closed. */
export async function findMissingScopeFeature(
	organizationId: string | null,
	scope: string,
): Promise<MissingScopeFeature | null> {
	const feature = apiConfig.apiKeyScopeFeatures[scope];
	if (!feature) return null;
	if (organizationId) {
		const entitlement = await getOrgEntitlement(organizationId);
		if (entitlement.features.includes(feature)) return null;
	}
	const upgradeUrl = env.NEXT_PUBLIC_MARKETING_URL
		? `${env.NEXT_PUBLIC_MARKETING_URL}/pricing`
		: "/pricing";
	return { feature, upgradeUrl };
}

/** Refuses a new key whose scopes need a plan feature its org lacks (`apiKeyCreateScopeFeatures`); a personal key has no plan. */
export async function assertScopesCreatable(
	organizationId: string | undefined,
	scopes: readonly string[] | undefined,
): Promise<void> {
	if (Object.keys(apiConfig.apiKeyCreateScopeFeatures).length === 0) return;
	const { features } = organizationId
		? await getOrgEntitlement(organizationId)
		: { features: [] };
	const feature = missingCreateScopeFeature(features, scopes);
	if (feature) {
		throw new ORPCError("FORBIDDEN", {
			message: "Your plan does not include API keys with these scopes",
			data: { feature },
		});
	}
}
