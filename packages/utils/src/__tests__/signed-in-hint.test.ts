import { describe, expect, it } from "vitest";
import {
	hasSignedInHint,
	sharedCookieDomain,
	signedInHintCookieName,
} from "../signed-in-hint";

describe("signedInHintCookieName", () => {
	it("follows the Better Auth cookie prefix", () => {
		expect(signedInHintCookieName()).toBe("better-auth.signed_in");
		expect(signedInHintCookieName("better-auth-s3")).toBe(
			"better-auth-s3.signed_in",
		);
	});
});

describe("hasSignedInHint", () => {
	const name = "better-auth-s1.signed_in";

	it("is true only for the exact cookie with value 1", () => {
		expect(hasSignedInHint(`a=b; ${name}=1`, name)).toBe(true);
		expect(hasSignedInHint(`${name}=1`, name)).toBe(true);
	});

	it("ignores other slots, other values and empty cookies", () => {
		expect(hasSignedInHint("", name)).toBe(false);
		expect(hasSignedInHint("better-auth.signed_in=1", name)).toBe(false);
		expect(hasSignedInHint("x-better-auth-s1.signed_in=1", name)).toBe(false);
		expect(hasSignedInHint(`${name}=0`, name)).toBe(false);
		expect(hasSignedInHint(`${name}=`, name)).toBe(false);
	});
});

describe("sharedCookieDomain", () => {
	it("ignores a trailing dot", () => {
		expect(
			sharedCookieDomain("https://app.example.com.", "https://example.com"),
		).toBe("example.com");
	});

	it("returns the shared parent of two subdomains", () => {
		expect(
			sharedCookieDomain("https://app.example.com", "https://www.example.com"),
		).toBe("example.com");
		expect(
			sharedCookieDomain("https://app.example.com", "https://example.com"),
		).toBe("example.com");
		expect(
			sharedCookieDomain(
				"https://app.eu.example.com",
				"https://www.eu.example.com",
			),
		).toBe("eu.example.com");
		expect(
			sharedCookieDomain("https://app.acme.co.uk", "https://acme.co.uk"),
		).toBe("acme.co.uk");
	});

	it("stays host-only when there is no shared registrable domain", () => {
		// Same host: a host-only cookie already reaches both apps.
		expect(
			sharedCookieDomain("https://example.com", "https://example.com/blog"),
		).toBeUndefined();
		// Different sites.
		expect(
			sharedCookieDomain("https://app.example.com", "https://example.org"),
		).toBeUndefined();
		// Public suffixes a browser refuses as cookie domain.
		expect(
			sharedCookieDomain("https://app.foo.co.uk", "https://www.bar.co.uk"),
		).toBeUndefined();
		expect(
			sharedCookieDomain("https://app.vercel.app", "https://site.vercel.app"),
		).toBeUndefined();
		// Fully qualified names (trailing dot) are the same host.
		expect(
			sharedCookieDomain("https://a.vercel.app.", "https://b.vercel.app"),
		).toBeUndefined();
		// Coolify / wildcard-DNS default hosts.
		expect(
			sharedCookieDomain(
				"http://app.1.2.3.4.sslip.io",
				"http://www.1.2.3.4.sslip.io",
			),
		).toBe("1.2.3.4.sslip.io");
		expect(
			sharedCookieDomain("http://app.sslip.io", "http://site.sslip.io"),
		).toBeUndefined();
		expect(
			sharedCookieDomain("http://app.nip.io", "http://site.nip.io"),
		).toBeUndefined();
		expect(
			sharedCookieDomain("http://app.traefik.me", "http://site.traefik.me"),
		).toBeUndefined();
		// localhost / IPs: cookies ignore ports, host-only works across slots.
		expect(
			sharedCookieDomain("http://localhost:3100", "http://localhost:3101"),
		).toBeUndefined();
		expect(
			sharedCookieDomain("http://127.0.0.1:3000", "http://127.0.0.1:3001"),
		).toBeUndefined();
		// Missing or invalid URLs.
		expect(
			sharedCookieDomain(undefined, "https://example.com"),
		).toBeUndefined();
		expect(
			sharedCookieDomain("not a url", "https://example.com"),
		).toBeUndefined();
	});
});
