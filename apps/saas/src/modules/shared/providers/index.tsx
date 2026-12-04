"use client";

import { ConsentProvider } from "@fuutu/analytics/consent";
import { useMotionPreference } from "@fuutu/ui";
import type { PropsWithChildren } from "react";
import { QueryProvider } from "./query-provider";
import { ThemeProvider } from "./theme-provider";

// SaaS root layout mounts <ConsentBanner /> + <AnalyticsScript /> — both
// rely on <ConsentProvider> via useConsent(). Mounting it here keeps the
// auth-wall analytics path consistent with the marketing app.
export function Providers({ children }: PropsWithChildren) {
	return (
		<ThemeProvider>
			<ConsentProvider>
				<MotionPreferenceSync />
				<QueryProvider>{children}</QueryProvider>
			</ConsentProvider>
		</ThemeProvider>
	);
}

/** Applies the stored motion preference (/design/motion); renders nothing. */
function MotionPreferenceSync() {
	useMotionPreference();
	return null;
}
