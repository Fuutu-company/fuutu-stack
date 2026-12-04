"use client";

import type { CSSProperties } from "react";
import { Toaster as Sonner } from "sonner";
import { TOAST_STATUS_TOKENS, TOAST_TINT_PERCENT } from "../lib/toast-tint";

type SonnerProps = React.ComponentProps<typeof Sonner>;

type ToasterProps = Omit<SonnerProps, "theme"> & {
	/**
	 * The app's resolved theme (next-themes `resolvedTheme`). Required: with
	 * Sonner's own default the toasts follow the OS instead of the app.
	 */
	theme: "light" | "dark";
};

const tint = (token: string, percent: number) =>
	`color-mix(in srgb, var(--${token}) ${percent}%, var(--popover))`;

/**
 * Sonner ships unlayered CSS, which beats Tailwind's `@layer utilities`, so
 * the surface colors go through Sonner's own CSS variables. Set inline on the
 * toaster element, they override both of its built-in light and dark palettes.
 */
const TOKEN_VARS = {
	"--normal-bg": "var(--popover)",
	"--normal-text": "var(--popover-foreground)",
	"--normal-border": "var(--border)",
	"--border-radius": "var(--radius-2xl)",
	...Object.fromEntries(
		Object.entries(TOAST_STATUS_TOKENS).flatMap(([type, token]) => [
			[`--${type}-bg`, tint(token, TOAST_TINT_PERCENT)],
			[`--${type}-border`, tint(token, 40)],
			[`--${type}-text`, "var(--popover-foreground)"],
		]),
	),
} as CSSProperties;

/** Status color for the inline-start accent bar of each status toast. */
const ACCENT = [
	"data-[type=success]:border-s-4! data-[type=success]:border-s-success!",
	"data-[type=error]:border-s-4! data-[type=error]:border-s-destructive!",
	"data-[type=warning]:border-s-4! data-[type=warning]:border-s-warning!",
	"data-[type=info]:border-s-4! data-[type=info]:border-s-info!",
].join(" ");

const Toaster = ({ theme, style, toastOptions, ...props }: ToasterProps) => {
	return (
		<Sonner
			theme={theme}
			richColors
			className="toaster group"
			style={{ ...TOKEN_VARS, ...style }}
			toastOptions={{
				...toastOptions,
				classNames: {
					toast: `font-sans shadow-lg ${ACCENT}`,
					description: "text-muted-foreground!",
					actionButton: "bg-primary! text-primary-foreground!",
					cancelButton: "bg-muted! text-muted-foreground!",
					...toastOptions?.classNames,
				},
			}}
			{...props}
		/>
	);
};

export { Toaster, type ToasterProps };
