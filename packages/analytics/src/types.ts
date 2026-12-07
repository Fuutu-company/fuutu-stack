/** Provider-agnostic web analytics. Docs: observability/analytics */

export type AnalyticsProviderId =
	| "umami"
	| "plausible"
	| "pirsch"
	| "mixpanel"
	| "ga4"
	| "noop";

export interface AnalyticsEventProps {
	[key: string]: string | number | boolean | null | undefined;
}

export interface AnalyticsScriptProps {
	src: string;
	strategy: "afterInteractive" | "lazyOnload" | "beforeInteractive";
	attributes?: Record<string, string>;
}

export interface AnalyticsCspOrigins {
	/** `script-src` (the provider's script). */
	scriptSrc: string[];
	/** `connect-src` (event collection). */
	connectSrc: string[];
}

export interface AnalyticsProvider {
	readonly id: AnalyticsProviderId;
	/** Cookieless providers ship `false`, third-party trackers `true`. Overridden by `analyticsConfig.requireConsent`. */
	readonly requiresConsent: boolean;
	/**
	 * Show the banner although tracking needs no consent (transparency; a deny is
	 * still honored). Ignored when `requiresConsent` is true.
	 */
	readonly showConsentBanner: boolean;
	/** MUST swallow errors: analytics never breaks the app. */
	trackEvent(name: string, props?: AnalyticsEventProps): void;
	/** For SPA-style manual sends; script providers auto-track. */
	trackPageview(url?: string): void;
	/** Null when no client script is needed. */
	getScriptProps?(): AnalyticsScriptProps | null;
	/**
	 * Lets an opt-out stop an already loaded script. Without it, <AnalyticsScript />
	 * reloads the page on withdrawal (`consentWithdrawalStrategy`).
	 */
	installConsentGate?(hasConsent: () => boolean): void;
	/** CSP origins; omit when the provider injects no script and calls no browser endpoint. */
	getCspOrigins?(): AnalyticsCspOrigins;
}
