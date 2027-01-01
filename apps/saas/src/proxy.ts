import {
	hasApiKeyCredential,
	hasSessionCookie,
} from "@fuutu/auth/session-cookie";
import {
	KIT_FINGERPRINT_HEADER_NAME,
	KIT_FINGERPRINT_HEADER_VALUE,
} from "@fuutu/config";
import { env } from "@fuutu/env/saas";
import { matchesPublicPath } from "@fuutu/utils/public-path";
import { type NextRequest, NextResponse } from "next/server";
import { APP_PUBLIC_PREFIXES } from "./proxy-public";

/**
 * Stamp the kit fingerprint on every NextResponse the proxy returns.
 * This is the third independent emission point (alongside the Hono
 * middleware in `@fuutu/api` and the `headers()` block in
 * `next.config.ts`) so the Fuutu compliance crawler still sees the
 * fingerprint even if a downstream user comments out one of the other
 * two. Removing it is a license violation (LICENSE.md §6(5), §7).
 */
function stamp(response: NextResponse): NextResponse {
	response.headers.set(
		KIT_FINGERPRINT_HEADER_NAME,
		KIT_FINGERPRINT_HEADER_VALUE,
	);
	return response;
}

/**
 * Optimistic auth pre-check; real auth is in the layouts. `/api` is not
 * skipped wholesale: oRPC procedures authenticate themselves.
 */
const PUBLIC_PREFIXES = [
	"/api/auth",
	"/api/health",
	"/api/version",
	// reason: public pricing for other sites and agents (publicProcedure, no
	// provider ids or limits); only this exact path, not the other payments routes.
	{ exact: "/api/payments/plans" },
	// reason: signed webhooks — every payments provider is verified by its HMAC
	// header in handlePaymentsWebhook. Never add a bypass without a signature check.
	"/api/webhooks",
	// reason: public OpenAPI docs; procedures still gate themselves.
	"/api/docs",
	"/api/spec.json",
	// reason: schedulers authenticate with `Bearer CRON_SECRET` (501 when unset).
	"/api/cron",
	// reason: MCP — API key or OAuth token per request (resolveMcpPrincipal);
	// anonymous callers reach `public` tools only.
	"/api/mcp",
	// reason: OAuth discovery metadata (RFC 8414 / 9728) is public by spec.
	"/.well-known",
	"/auth",
	"/image-proxy",
	// reason: robots.txt only says "Disallow: /".
	{ exact: "/robots.txt" },
	// reason: app-owned prefixes, each documented in proxy-public.ts
	...APP_PUBLIC_PREFIXES,
];
const AUTH_PREFIX = "/auth";

function isPublic(pathname: string): boolean {
	if (pathname === "/") return true;
	return matchesPublicPath(pathname, PUBLIC_PREFIXES);
}

export async function proxy(req: NextRequest) {
	const { pathname } = req.nextUrl;

	// Server layouts branch on the pathname (org gates); layouts get no searchParams.
	const requestHeaders = new Headers(req.headers);
	requestHeaders.set("x-pathname", pathname);
	requestHeaders.set("x-search", req.nextUrl.search);

	if (isPublic(pathname)) {
		return stamp(NextResponse.next({ request: { headers: requestHeaders } }));
	}

	const hasSession = hasSessionCookie(req, env.FUUTU_AUTH_COOKIE_PREFIX);

	// API-key requests carry no cookie (verified in the oRPC context); don't bounce them.
	const hasApiKey = hasApiKeyCredential(req.headers);

	if (!hasSession && !hasApiKey) {
		const loginUrl = new URL(`${AUTH_PREFIX}/sign-in`, req.url);
		loginUrl.searchParams.set("redirect", pathname);
		return stamp(NextResponse.redirect(loginUrl));
	}

	// Forced-mode org check stays in `requireOrg()`: a cookie can't tell "no active
	// org" from "no memberships".
	return stamp(NextResponse.next({ request: { headers: requestHeaders } }));
}

export default proxy;

export const config = {
	matcher: [
		"/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
		"/api/:path*",
	],
};
