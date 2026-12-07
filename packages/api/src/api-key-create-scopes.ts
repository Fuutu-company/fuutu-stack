import type { ApiKeyScope } from "./api-key-scopes";
import { apiConfig } from "./config";

/** Scopes an org with these plan features may put on a new key (`apiConfig.apiKeyCreateScopeFeatures`). */
export function creatableApiKeyScopes(
	features: readonly string[],
	scopes: readonly ApiKeyScope[] = apiConfig.apiKeyScopes,
): ApiKeyScope[] {
	const gates = apiConfig.apiKeyCreateScopeFeatures;
	return scopes.filter((scope) => {
		const feature = gates[scope];
		return !feature || features.includes(feature);
	});
}

/** The feature a new key with these scopes needs and the org lacks, or `null`. Unscoped = every scope. */
export function missingCreateScopeFeature(
	features: readonly string[],
	scopes: readonly string[] | undefined,
): string | null {
	const gates = apiConfig.apiKeyCreateScopeFeatures;
	const needed = scopes?.length
		? scopes.map((scope) => gates[scope])
		: Object.values(gates);
	return (
		needed.find(
			(feature): feature is string =>
				feature !== undefined && !features.includes(feature),
		) ?? null
	);
}
