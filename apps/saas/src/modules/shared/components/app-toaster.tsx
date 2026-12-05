"use client";

import { Toaster } from "@fuutu/ui";
import { useTheme } from "next-themes";
import type { ComponentProps } from "react";

/**
 * The root `Toaster`, following the app's theme (next-themes class), not the
 * OS. `resolvedTheme` is undefined until next-themes reads its storage; the
 * toaster holds no toasts before hydration, so light is a safe fallback.
 * Other Toaster props (position, offset, …) pass through, so an app places
 * its toasts in the layout without forking this wrapper.
 */
export function AppToaster(
	props: Omit<ComponentProps<typeof Toaster>, "theme">,
) {
	const { resolvedTheme } = useTheme();
	return (
		<Toaster {...props} theme={resolvedTheme === "dark" ? "dark" : "light"} />
	);
}
