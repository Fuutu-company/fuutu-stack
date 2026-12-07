import { analyticsConfig } from "../config";
import { redactUrl } from "../redact-url";
import type {
	AnalyticsCspOrigins,
	AnalyticsEventProps,
	AnalyticsProvider,
	AnalyticsScriptProps,
} from "../types";

interface UmamiGlobal {
	track: (
		nameOrPayload?: string | Record<string, unknown>,
		props?: AnalyticsEventProps,
	) => void;
}

/** Called by the script before each send (`data-before-send`). */
const BEFORE_SEND_GLOBAL = "__fuutuUmamiBeforeSend";

function getUmami(): UmamiGlobal | undefined {
	return (globalThis as { umami?: UmamiGlobal }).umami;
}

/**
 * Cookieless, so it tracks without consent; the banner is a notice with an
 * opt-out. `data-before-send` needs Umami v2.18.0+: older self-hosted trackers
 * keep auto-tracking page views after an opt-out. Docs: observability/analytics/umami
 */
export const umamiAnalyticsProvider: AnalyticsProvider = {
	id: "umami",
	requiresConsent: false,
	showConsentBanner: true,

	trackEvent(name, props) {
		try {
			getUmami()?.track(name, props);
		} catch {
			// analytics never breaks the app
		}
	},

	trackPageview(url) {
		try {
			if (url) {
				getUmami()?.track({ url: redactUrl(url) });
			} else {
				getUmami()?.track();
			}
		} catch {
			// noop
		}
	},

	getScriptProps(): AnalyticsScriptProps | null {
		if (!analyticsConfig.websiteId) return null;
		return {
			src: umamiScriptUrl(),
			strategy: "afterInteractive",
			attributes: {
				"data-website-id": analyticsConfig.websiteId,
				"data-auto-track": "true",
				"data-do-not-track": "true",
				"data-before-send": BEFORE_SEND_GLOBAL,
			},
		};
	},

	installConsentGate(hasConsent) {
		// Null drops the send; auth-link secrets are stripped from URLs here too.
		(globalThis as Record<string, unknown>)[BEFORE_SEND_GLOBAL] = (
			_type: string,
			payload: unknown,
		) => (hasConsent() ? redactPayloadUrls(payload) : null);
	},

	getCspOrigins(): AnalyticsCspOrigins {
		if (!analyticsConfig.websiteId) return { scriptSrc: [], connectSrc: [] };
		try {
			const origin = new URL(umamiScriptUrl()).origin;
			return { scriptSrc: [origin], connectSrc: [origin] };
		} catch {
			return { scriptSrc: [], connectSrc: [] };
		}
	},
};

function redactPayloadUrls(payload: unknown): unknown {
	if (typeof payload !== "object" || payload === null) return payload;
	const record = payload as Record<string, unknown>;
	let next: Record<string, unknown> | null = null;
	for (const key of ["url", "referrer"] as const) {
		const value = record[key];
		if (typeof value !== "string") continue;
		const redacted = redactUrl(value);
		if (redacted !== value) {
			next ??= { ...record };
			next[key] = redacted;
		}
	}
	return next ?? payload;
}

function umamiScriptUrl(): string {
	return analyticsConfig.scriptUrl ?? "https://cloud.umami.is/script.js";
}
