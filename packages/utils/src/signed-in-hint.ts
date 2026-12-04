/**
 * "Signed-in hint" cookie — shared by `@fuutu/auth` (sets and clears it next
 * to the session cookie) and the public apps (read it client-side to show
 * "Go to dashboard" instead of "Sign in").
 *
 * The cookie holds only `1`: no token, no user data. It is not httpOnly so
 * the marketing site can read it, and it is purely cosmetic — the app still
 * verifies the session on every request.
 */

/** Better Auth's default cookie prefix (no `FUUTU_AUTH_COOKIE_PREFIX`). */
export const DEFAULT_AUTH_COOKIE_PREFIX = "better-auth";

export const SIGNED_IN_HINT_VALUE = "1";

/**
 * `<prefix>.signed_in` — follows the auth cookie prefix, so parallel
 * projects on localhost (port slots, `better-auth-s<N>`) never see each
 * other's sign-in.
 */
export function signedInHintCookieName(prefix?: string): string {
	return `${prefix || DEFAULT_AUTH_COOKIE_PREFIX}.signed_in`;
}

/** Whether a `document.cookie` / `Cookie` header string carries the hint. */
export function hasSignedInHint(cookieString: string, name: string): boolean {
	return cookieString
		.split(";")
		.some((part) => part.trim() === `${name}=${SIGNED_IN_HINT_VALUE}`);
}

// Multi-label public suffixes (second level under a country code) and
// shared hosting suffixes a browser refuses as a cookie `Domain`. Not the
// full Public Suffix List — set `authConfig.signedInHint.cookieDomain`
// explicitly for anything unusual.
const SECOND_LEVEL_LABELS = new Set([
	"ac",
	"co",
	"com",
	"edu",
	"gov",
	"net",
	"org",
	"ne",
	"or",
	"go",
]);
const SHARED_HOSTING_SUFFIXES = new Set([
	"vercel.app",
	"netlify.app",
	"github.io",
	"pages.dev",
	"workers.dev",
	"herokuapp.com",
	"onrender.com",
	"fly.dev",
	"railway.app",
	"up.railway.app",
	"azurewebsites.net",
	"amplifyapp.com",
	"web.app",
	"firebaseapp.com",
	// Wildcard DNS (Coolify's default hosts): `<ip>.sslip.io` is one site.
	"sslip.io",
	"nip.io",
	"traefik.me",
]);

function hostnameOf(url: string | undefined): string | undefined {
	if (!url) return undefined;
	try {
		// `example.com.` (fully qualified) is the same host as `example.com`.
		return new URL(url).hostname.toLowerCase().replace(/\.$/, "");
	} catch {
		return undefined;
	}
}

function isPublicSuffix(domain: string): boolean {
	const labels = domain.split(".");
	if (labels.length < 2) return true;
	if (SHARED_HOSTING_SUFFIXES.has(domain)) return true;
	// e.g. co.uk, com.au
	return labels.length === 2 && SECOND_LEVEL_LABELS.has(labels[0] ?? "");
}

/**
 * The parent domain two app URLs share (e.g. `app.example.com` +
 * `www.example.com` → `example.com`), for a cookie both can read.
 * `undefined` → set the cookie host-only: same host, unrelated sites,
 * a public suffix, localhost or an IP address (cookies ignore ports, so
 * localhost works across port-slot ports without a Domain).
 */
export function sharedCookieDomain(
	urlA: string | undefined,
	urlB: string | undefined,
): string | undefined {
	const a = hostnameOf(urlA);
	const b = hostnameOf(urlB);
	if (!a || !b || a === b) return undefined;
	const isIp = (host: string) => /^[\d.]+$/.test(host) || host.includes(":");
	if (isIp(a) || isIp(b)) return undefined;

	const aLabels = a.split(".").reverse();
	const bLabels = b.split(".").reverse();
	const shared: string[] = [];
	for (let i = 0; i < Math.min(aLabels.length, bLabels.length); i++) {
		if (aLabels[i] !== bLabels[i]) break;
		shared.push(aLabels[i] as string);
	}
	const domain = shared.reverse().join(".");
	if (!domain || isPublicSuffix(domain)) return undefined;
	return domain;
}
