import { env } from "@fuutu/env/public";
import { getSafeRedirect as safeRedirect } from "@fuutu/utils/redirect";
import { authConfig } from "./config";

// Auth wrapper around `@fuutu/utils/redirect` with the `afterSignIn` fallback and the app origin allow-list.
function getAllowedOrigins(): string[] {
	return [env.NEXT_PUBLIC_SAAS_URL].filter((origin): origin is string =>
		Boolean(origin),
	);
}

export function getSafeRedirect(redirect: string | null | undefined): string {
	return safeRedirect(redirect, {
		fallback: authConfig.redirects.afterSignIn,
		allowedOrigins: getAllowedOrigins(),
	});
}

/** An explicit safe target (e.g. an invitation link), else `afterEmailVerification`. */
export function getEmailVerificationRedirect(
	redirect: string | null | undefined,
): string {
	return safeRedirect(redirect, {
		fallback: authConfig.redirects.afterEmailVerification,
		allowedOrigins: getAllowedOrigins(),
	});
}

/**
 * Invitation id when the target is the accept-invitation page, else null.
 * Pass the SANITIZED target: the raw param could carry an id from an external URL the sanitizer rejected.
 */
export function extractInvitationId(
	redirectTo: string | null | undefined,
): string | null {
	if (!redirectTo) return null;
	try {
		const url = new URL(redirectTo, "http://localhost");
		return url.pathname.replace(/\/$/, "") === "/auth/accept-invitation"
			? url.searchParams.get("id")
			: null;
	} catch {
		return null;
	}
}

/** Pages a signed-in visitor is bounced away from; never a target (would loop). */
const AUTH_ENTRY_PATHS = new Set(["/auth/sign-in", "/auth/sign-up"]);

/** Decoded pathname without duplicate or trailing slashes; null if malformed. */
function normalizePathname(pathname: string): string | null {
	try {
		return decodeURIComponent(pathname)
			.replace(/\/{2,}/g, "/")
			.replace(/\/+$/, "");
	} catch {
		return null;
	}
}

/**
 * The safe `redirect` param, else `afterSignIn`. `null` keeps the page for a signed OAuth request (`sig`):
 * the MCP authorization server sends signed-in users there for `prompt=login`.
 */
export function getSignedInRedirect(
	params: Record<string, string | string[] | undefined>,
): string | null {
	if (params.sig !== undefined) return null;
	const raw = typeof params.redirect === "string" ? params.redirect : null;
	const target = getSafeRedirect(raw);
	const { pathname } = new URL(target, "http://localhost");
	const normalized = normalizePathname(pathname);
	return normalized === null || AUTH_ENTRY_PATHS.has(normalized)
		? getSafeRedirect(null)
		: target;
}
