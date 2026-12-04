"use client";

import { Toaster } from "@fuutu/ui";
import { useTheme } from "next-themes";

/**
 * The root `Toaster`, following the app's theme (next-themes class), not the
 * OS. `resolvedTheme` is undefined until next-themes reads its storage; the
 * toaster holds no toasts before hydration, so light is a safe fallback.
 */
export function AppToaster() {
	const { resolvedTheme } = useTheme();
	return <Toaster theme={resolvedTheme === "dark" ? "dark" : "light"} />;
}
