import { env } from "@fuutu/env/marketing";
import type { AnalyticsProviderId } from "./types";

export interface AnalyticsConfig {
	provider: AnalyticsProviderId;
	/** Umami websiteId, Plausible domain, GA4 measurementId, … */
	websiteId?: string;
	/** Self-hosted script URL; self-hosted Umami needs v2.18.0+ for the opt-out (`data-before-send`). */
	scriptUrl?: string;
	/** `true` gates every provider, `false` none; unset = the provider's `requiresConsent`. */
	requireConsent?: boolean;
	/** Unset = the provider's `showConsentBanner`; no effect when consent is required. */
	showConsentBanner?: boolean;
	consentCookieName: string;
	/** Parent domain (e.g. `.example.com`) to share the decision across subdomains; unset = current host. */
	consentCookieDomain?: string;
	/** Seconds (default 1 year). */
	consentCookieMaxAge: number;
	/** Window event fired on a decision change. */
	consentEventName: string;
	/** Stripped from page and referrer URLs (auth links carry tokens there). Remove one only if no page puts a secret in it. */
	redactedQueryParams: readonly string[];
}

export const analyticsConfig: AnalyticsConfig = {
	provider: env.NEXT_PUBLIC_ANALYTICS_PROVIDER ?? "umami",
	websiteId: env.NEXT_PUBLIC_UMAMI_WEBSITE_ID,
	scriptUrl: env.NEXT_PUBLIC_UMAMI_SCRIPT_URL,
	requireConsent: env.NEXT_PUBLIC_ANALYTICS_REQUIRE_CONSENT,
	showConsentBanner: env.NEXT_PUBLIC_ANALYTICS_SHOW_CONSENT_BANNER,
	consentCookieDomain: env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN,
	consentCookieName: "fuutu.consent.v1",
	consentCookieMaxAge: 31_536_000,
	consentEventName: "fuutu:consent",
	redactedQueryParams: ["token", "email", "id", "code", "sig", "state"],
};
