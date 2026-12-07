const BEARER_PREFIX = "bearer ";
// Clients send `${VAR}` literally when the env var is unset: no credential, not a bad key.
const UNEXPANDED_PLACEHOLDER = /^\$\{[^}]*\}$/;

/** `Authorization: Bearer <token>` first, then the fallback header; `null` without a usable credential. */
export function extractBearerToken(
	headers: Headers,
	fallbackHeader?: string,
): string | null {
	const authorization = headers.get("authorization");
	let token: string | null = null;
	if (authorization?.toLowerCase().startsWith(BEARER_PREFIX)) {
		token = authorization.slice(BEARER_PREFIX.length).trim();
	}
	if (!token && fallbackHeader) {
		token = headers.get(fallbackHeader)?.trim() ?? null;
	}
	if (!token || UNEXPANDED_PLACEHOLDER.test(token)) return null;
	return token;
}
