import { env } from "@fuutu/env/saas";
import { getOrgEntitlement } from "@fuutu/payments";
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
