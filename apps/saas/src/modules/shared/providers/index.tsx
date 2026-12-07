"use client";

import { ConsentProvider } from "@fuutu/analytics/consent";
import type { PropsWithChildren } from "react";
import { QueryProvider } from "./query-provider";
import { ThemeProvider } from "./theme-provider";

// The root layout's consent banner and analytics script need the ConsentProvider.
export function Providers({ children }: PropsWithChildren) {
	return (
		<ThemeProvider>
			<ConsentProvider>
				<QueryProvider>{children}</QueryProvider>
			</ConsentProvider>
		</ThemeProvider>
	);
}
