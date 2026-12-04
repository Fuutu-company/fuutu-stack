/**
 * Status toasts sit on the popover surface with a calm tint of their status
 * color: `color-mix(in srgb, var(--<token>) <percent>%, var(--popover))`.
 * The contrast audit (`toast-tint` pairs) measures text on exactly this mix.
 */
export const TOAST_TINT_PERCENT = 12;

/** Sonner toast type → kit status token. */
export const TOAST_STATUS_TOKENS = {
	success: "success",
	error: "destructive",
	warning: "warning",
	info: "info",
} as const;
