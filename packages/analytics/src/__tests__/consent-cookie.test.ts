import { afterEach, describe, expect, it } from "vitest";
import { analyticsConfig } from "../config";
import { buildConsentCookie } from "../consent-cookie";

const originalDomain = analyticsConfig.consentCookieDomain;

afterEach(() => {
	analyticsConfig.consentCookieDomain = originalDomain;
});

describe("buildConsentCookie", () => {
	it("always contains name, value, max-age, path and SameSite", () => {
		const cookie = buildConsentCookie("granted");
		expect(cookie).toContain(`${analyticsConfig.consentCookieName}=granted`);
		expect(cookie).toContain(`max-age=${analyticsConfig.consentCookieMaxAge}`);
		expect(cookie).toContain("path=/");
		expect(cookie).toContain("SameSite=Lax");
	});

	it("stores an acknowledged notice as its own value", () => {
		expect(buildConsentCookie("acknowledged")).toContain(
			`${analyticsConfig.consentCookieName}=acknowledged`,
		);
	});

	it("does not set a domain attribute by default (host-scoped)", () => {
		// Regression: a derived `domain=.co.uk` is a public suffix browsers reject.
		expect(buildConsentCookie("granted")).not.toContain("domain=");
	});

	it("sets domain only when consentCookieDomain is explicitly configured", () => {
		analyticsConfig.consentCookieDomain = ".fuutustack.com";
		expect(buildConsentCookie("denied")).toContain("domain=.fuutustack.com");
	});

	it("adds Secure only over https", () => {
		expect(buildConsentCookie("granted", { secure: true })).toContain("Secure");
		expect(buildConsentCookie("granted", { secure: false })).not.toContain(
			"Secure",
		);
		expect(buildConsentCookie("granted")).not.toContain("Secure");
	});
});
