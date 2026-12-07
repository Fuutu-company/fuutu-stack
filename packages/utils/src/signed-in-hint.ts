/**
 * Signed-in hint cookie: holds only `1`, not httpOnly so public apps can read it.
 * Purely cosmetic; the app still verifies the session on every request.
 */

export const DEFAULT_AUTH_COOKIE_PREFIX = "better-auth";

export const SIGNED_IN_HINT_VALUE = "1";

/** Follows the auth cookie prefix so parallel localhost projects stay apart. */
export function signedInHintCookieName(prefix?: string): string {
	return `${prefix || DEFAULT_AUTH_COOKIE_PREFIX}.signed_in`;
}

export function hasSignedInHint(cookieString: string, name: string): boolean {
	return cookieString
		.split(";")
		.some((part) => part.trim() === `${name}=${SIGNED_IN_HINT_VALUE}`);
}

// Suffixes a browser refuses as cookie `Domain`. Not the full Public Suffix
// List: set `authConfig.signedInHint.cookieDomain` for anything unusual.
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
	return labels.length === 2 && SECOND_LEVEL_LABELS.has(labels[0] ?? "");
}

/** Parent domain two app URLs share, or `undefined` for a host-only cookie. */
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
