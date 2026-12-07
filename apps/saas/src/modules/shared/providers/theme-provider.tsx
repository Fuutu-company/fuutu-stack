"use client";

import { config } from "@fuutu/config";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import { type PropsWithChildren, useSyncExternalStore } from "react";

const subscribe = () => () => {};

export function ThemeProvider({ children }: PropsWithChildren) {
	// True only for a client-only render (e.g. Next's 404 shell): React 19 errors on
	// client-created executable scripts, so the no-flash script becomes a data block.
	const clientRendered = useSyncExternalStore(
		subscribe,
		() => true,
		() => false,
	);

	return (
		<NextThemesProvider
			attribute="class"
			defaultTheme={config.theme.defaultMode}
			enableSystem={false} // intentional: config.theme.defaultMode controls the default; OS preference is not used
			disableTransitionOnChange
			scriptProps={clientRendered ? { type: "application/json" } : undefined}
		>
			{children}
		</NextThemesProvider>
	);
}
