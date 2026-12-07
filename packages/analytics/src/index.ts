import { createLogger } from "@fuutu/logs";
import { analyticsConfig } from "./config";
import { readConsentCookie } from "./consent-cookie";
import {
	ga4AnalyticsProvider,
	mixpanelAnalyticsProvider,
	noopAnalyticsProvider,
	pirschAnalyticsProvider,
	plausibleAnalyticsProvider,
} from "./providers/skeletons";
import { umamiAnalyticsProvider } from "./providers/umami";
import type {
	AnalyticsCspOrigins,
	AnalyticsEventProps,
	AnalyticsProvider,
} from "./types";

export {
	type AnalyticsConfig,
	analyticsConfig,
} from "./config";
export {
	ga4AnalyticsProvider,
	mixpanelAnalyticsProvider,
	noopAnalyticsProvider,
	pirschAnalyticsProvider,
	plausibleAnalyticsProvider,
} from "./providers/skeletons";
export { umamiAnalyticsProvider } from "./providers/umami";
export type {
	AnalyticsCspOrigins,
	AnalyticsEventProps,
	AnalyticsProvider,
	AnalyticsProviderId,
	AnalyticsScriptProps,
} from "./types";

const log = createLogger({ scope: "analytics:resolve" });

// Once per provider: trackEvent() resolves on every event.
const warnedProviders = new Set<string>();
const warnOnce = (id: string, message: string) => {
	if (warnedProviders.has(id)) return;
	warnedProviders.add(id);
	log.warn(message);
};

export function resolveAnalyticsProvider(): AnalyticsProvider {
	switch (analyticsConfig.provider) {
		case "umami":
			return umamiAnalyticsProvider;
		case "plausible":
		case "pirsch":
		case "mixpanel":
		case "ga4": {
			// Silent no-ops so analytics never breaks a render; warn once about the misconfig.
			const providers = {
				plausible: plausibleAnalyticsProvider,
				pirsch: pirschAnalyticsProvider,
				mixpanel: mixpanelAnalyticsProvider,
				ga4: ga4AnalyticsProvider,
			} as const;
			warnOnce(
				analyticsConfig.provider,
				`analytics provider "${analyticsConfig.provider}" is a skeleton (not implemented) — events and scripts are no-ops.`,
			);
			return providers[analyticsConfig.provider];
		}
		case "noop":
			return noopAnalyticsProvider;
		default:
			warnOnce(
				analyticsConfig.provider,
				`unknown provider "${analyticsConfig.provider}", falling back to noop.`,
			);
			return noopAnalyticsProvider;
	}
}

/** `analyticsConfig.requireConsent` overrides the provider default. */
export function providerRequiresConsent(): boolean {
	return (
		analyticsConfig.requireConsent ?? resolveAnalyticsProvider().requiresConsent
	);
}

/** Always true when consent is required, else there is no way to grant it. */
export function consentBannerVisible(): boolean {
	if (providerRequiresConsent()) return true;
	return (
		analyticsConfig.showConsentBanner ??
		resolveAnalyticsProvider().showConsentBanner
	);
}

/**
 * `"consent"`: ask before tracking (Accept / Decline). `"notice"`: cookieless
 * analytics already run, offer an opt-out (OK / Opt out). Docs: observability/analytics/consent
 */
export type ConsentBannerMode = "consent" | "notice";

export function consentBannerMode(): ConsentBannerMode {
	return providerRequiresConsent() ? "consent" : "notice";
}

/** An OK on a notice is no consent, so a switch to a consent-required provider asks again. */
export function consentDecisionNeeded(value: string | null): boolean {
	if (value === "granted" || value === "denied") return false;
	return consentBannerMode() === "consent" || value !== "acknowledged";
}

/**
 * Consent-free providers still honor an explicit `"denied"` (a decline is a
 * real opt-out). A loaded script is gated via the provider's `installConsentGate`.
 */
export function hasTrackingConsent(): boolean {
	const value = readConsentCookie();
	if (!providerRequiresConsent()) return value !== "denied";
	return value === "granted";
}

/** CSP origins of the active provider; `next.config.ts` spreads them, so a provider swap needs no edits. */
export function analyticsCspOrigins(): AnalyticsCspOrigins {
	try {
		return (
			resolveAnalyticsProvider().getCspOrigins?.() ?? {
				scriptSrc: [],
				connectSrc: [],
			}
		);
	} catch {
		return { scriptSrc: [], connectSrc: [] };
	}
}

/** No-ops on the server or without consent. */
export function trackEvent(name: string, props?: AnalyticsEventProps) {
	if (!hasTrackingConsent()) return;
	resolveAnalyticsProvider().trackEvent(name, props);
}

/** For SPA-style manual sends; script providers auto-track. */
export function trackPageview(url?: string) {
	if (!hasTrackingConsent()) return;
	resolveAnalyticsProvider().trackPageview(url);
}
