import { analyticsConfig } from "./config";

/**
 * Host-scoped unless `analyticsConfig.consentCookieDomain` is set: a derived
 * parent (`.co.uk`) would be a public suffix the browser rejects.
 * `"acknowledged"` is the OK on the notice banner, not a consent.
 */
export type ConsentCookieValue = "granted" | "denied" | "acknowledged";

export function buildConsentCookie(
	value: ConsentCookieValue,
	opts: { secure?: boolean } = {},
): string {
	const parts = [
		`${analyticsConfig.consentCookieName}=${value}`,
		`max-age=${analyticsConfig.consentCookieMaxAge}`,
		"path=/",
		"SameSite=Lax",
	];
	if (analyticsConfig.consentCookieDomain) {
		parts.push(`domain=${analyticsConfig.consentCookieDomain}`);
	}
	if (opts.secure) {
		parts.push("Secure");
	}
	return parts.join("; ");
}

/** Raw stored value, or null when absent or malformed (a foreign bare `%` must not crash). */
export function readConsentCookie(): string | null {
	if (typeof document === "undefined") return null;
	const name = `${analyticsConfig.consentCookieName}=`;
	const found = document.cookie
		.split(";")
		.map((c) => c.trim())
		.find((c) => c.startsWith(name));
	if (!found) return null;
	try {
		return decodeURIComponent(found.substring(name.length));
	} catch {
		return null;
	}
}

export function writeConsentCookie(value: ConsentCookieValue) {
	if (typeof document === "undefined") return;
	// JS must read it, so no httpOnly.
	// biome-ignore lint/suspicious/noDocumentCookie: JS-readable consent cookie by design
	document.cookie = buildConsentCookie(value, {
		secure: window.location.protocol === "https:",
	});
}
