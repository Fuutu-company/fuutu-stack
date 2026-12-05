"use client";

import { Toaster } from "@fuutu/ui";
import { useTheme } from "next-themes";
import type { ComponentProps } from "react";

/** Just below the 56 px app header, on phones too. */
const BELOW_HEADER = { top: 64 };

/**
 * No spot of the screen is free of page controls on every page, so a toast
 * lets the pointer through: clicks land on the page under it, and hovering
 * it does not pause it. Its buttons (close, action, cancel) still take the
 * pointer, but only on a toast that shows them (the front one, or every one
 * while the stack is expanded), never on a hidden one. Keyboard focus,
 * Sonner's hotkey and `aria-live` are unchanged.
 */
const POINTER_THROUGH =
	"pointer-events-none [&[data-visible=true]:is([data-front=true],[data-expanded=true])_button]:pointer-events-auto";

/**
 * The root `Toaster`, following the app's theme (next-themes class), not the
 * OS. `resolvedTheme` is undefined until next-themes reads its storage; the
 * toaster holds no toasts before hydration, so light is a safe fallback.
 * Toasts open top right, just below the header, with a close button (a
 * pointer-through toast cannot be swiped away). Other Toaster props
 * (position, offset, …) pass through, so an app places its toasts in the
 * layout without forking this wrapper.
 */
export function AppToaster({
	position = "top-right",
	offset = BELOW_HEADER,
	mobileOffset = BELOW_HEADER,
	closeButton = true,
	toastOptions,
	...props
}: Omit<ComponentProps<typeof Toaster>, "theme"> = {}) {
	const { resolvedTheme } = useTheme();
	return (
		<Toaster
			position={position}
			offset={offset}
			mobileOffset={mobileOffset}
			closeButton={closeButton}
			{...props}
			toastOptions={{
				...toastOptions,
				className: [POINTER_THROUGH, toastOptions?.className]
					.filter(Boolean)
					.join(" "),
			}}
			theme={resolvedTheme === "dark" ? "dark" : "light"}
		/>
	);
}
