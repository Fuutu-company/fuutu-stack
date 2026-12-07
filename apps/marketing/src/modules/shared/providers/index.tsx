"use client";

import { ConsentProvider } from "@fuutu/analytics/consent";
import type { PropsWithChildren } from "react";
import { ThemeProvider } from "./theme-provider";

export function Providers({ children }: PropsWithChildren) {
	return (
		<ThemeProvider>
			<ConsentProvider>{children}</ConsentProvider>
		</ThemeProvider>
	);
}
