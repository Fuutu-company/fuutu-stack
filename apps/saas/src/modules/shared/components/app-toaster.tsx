"use client";

import { Toaster } from "@fuutu/ui";
import { useTheme } from "next-themes";
import type { ComponentProps } from "react";

const BELOW_HEADER = { top: 64 };

/**
 * No spot is free of page controls on every page, so toasts let the pointer
 * through; only visible toasts' buttons take it.
 */
const POINTER_THROUGH =
	"pointer-events-none [&[data-visible=true]:is([data-front=true],[data-expanded=true])_button]:pointer-events-auto";

/**
 * Follows the app theme (light until hydration, when there are no toasts).
 * Has a close button, since a pointer-through toast can't be swiped. Other
 * Toaster props pass through.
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
