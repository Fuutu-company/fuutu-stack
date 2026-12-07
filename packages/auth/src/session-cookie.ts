import { getSessionCookie } from "better-auth/cookies";

/** Optimistic check for `proxy.ts` (matches the `__Secure-` name too). Not a security boundary. */
export function hasSessionCookie(
	request: Request | Headers,
	cookiePrefix?: string,
): boolean {
	return (
		getSessionCookie(request, cookiePrefix ? { cookiePrefix } : undefined) !==
		null
	);
}

// Mirrors API_KEY_PREFIX in @fuutu/db so this stays proxy-safe; guarded by session-cookie-guard.
const API_KEY_BEARER_PREFIX = "bearer futu_sk_";

/** Optimistic check for `proxy.ts`; the API verifies the key. */
export function hasApiKeyCredential(headers: Headers): boolean {
	if (headers.get("x-api-key") !== null) return true;
	return (
		headers
			.get("authorization")
			?.toLowerCase()
			.startsWith(API_KEY_BEARER_PREFIX) ?? false
	);
}
