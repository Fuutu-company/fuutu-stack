/** Pure scope rules of the create dialog; the API re-checks every scope. */

export function offeredApiKeyScopes<S extends string>(
	all: readonly S[],
	adminOnly: readonly S[],
	isSystemAdmin: boolean,
): S[] {
	return all.filter((scope) => isSystemAdmin || !adminOnly.includes(scope));
}

export function initialApiKeyScopes<S extends string>(
	offered: readonly S[],
	preset: readonly string[],
): S[] {
	return offered.filter((scope) => preset.includes(scope));
}
