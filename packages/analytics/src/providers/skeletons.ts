import type { AnalyticsProvider, AnalyticsProviderId } from "../types";

/**
 * Silent on purpose (storage skeletons throw): analytics must never break a
 * render. No `getScriptProps`, or real third-party URLs with placeholder ids
 * would load after consent. Default `requiresConsent: true`.
 */
function makeSkeleton(
	id: AnalyticsProviderId,
	requiresConsent = true,
	showConsentBanner = true,
): AnalyticsProvider {
	return {
		id,
		requiresConsent,
		showConsentBanner,
		trackEvent() {
			// not implemented — skeleton provider
		},
		trackPageview() {
			// not implemented — skeleton provider
		},
	};
}

/** Activate: inject `https://plausible.io/js/script.js` + `data-domain`. */
export const plausibleAnalyticsProvider = makeSkeleton("plausible");

/** Server-side only; no script tag. */
export const pirschAnalyticsProvider = makeSkeleton("pirsch");

/** Activate: inject `https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js`. */
export const mixpanelAnalyticsProvider = makeSkeleton("mixpanel");

/** Activate: inject `https://www.googletagmanager.com/gtag/js?id=<G-*>`. */
export const ga4AnalyticsProvider = makeSkeleton("ga4");

// Never tracks: nothing to consent to.
export const noopAnalyticsProvider = makeSkeleton("noop", false, false);
