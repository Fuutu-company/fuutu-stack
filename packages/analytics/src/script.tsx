"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { analyticsConfig } from "./config";
import { needsReloadOnConsentChange } from "./consent-withdrawal";
import { hasTrackingConsent, resolveAnalyticsProvider } from "./index";

/**
 * Loads the provider script once tracking is allowed. On withdrawal a loaded
 * script stops via `installConsentGate`, else the page reloads without it.
 */
export function AnalyticsScript() {
	const [granted, setGranted] = useState(false);
	const grantedRef = useRef(false);

	useEffect(() => {
		const provider = resolveAnalyticsProvider();
		// Before the script loads, so an opt-out stops a loaded script too.
		provider.installConsentGate?.(hasTrackingConsent);
		const read = () => {
			const next = hasTrackingConsent();
			if (needsReloadOnConsentChange(provider, grantedRef.current, next)) {
				window.location.reload();
				return;
			}
			grantedRef.current = next;
			setGranted(next);
		};
		read();
		const handler = () => read();
		window.addEventListener(analyticsConfig.consentEventName, handler);
		return () =>
			window.removeEventListener(analyticsConfig.consentEventName, handler);
	}, []);

	if (!granted) return null;

	const provider = resolveAnalyticsProvider();
	const scriptProps = provider.getScriptProps?.();
	if (!scriptProps) return null;

	return (
		<Script
			src={scriptProps.src}
			strategy={scriptProps.strategy}
			{...(scriptProps.attributes ?? {})}
		/>
	);
}
