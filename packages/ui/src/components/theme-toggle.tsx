"use client";

import { cn } from "@fuutu/utils/cn";
import { Moon, Sun } from "lucide-react";
import { Button } from "./button";

export type ThemeToggleMode = "light" | "dark";

export interface ThemeToggleProps {
	/** The theme on screen (next-themes `resolvedTheme`); undefined before hydration. */
	resolvedTheme: string | undefined;
	/** Switches the theme (next-themes `setTheme`). */
	onThemeChange: (theme: ThemeToggleMode) => void;
	/** The modes the app allows (`config.theme.modes`). Fewer than two: no toggle. */
	modes: readonly ThemeToggleMode[];
	/** Accessible name from the app's translations. */
	label: string;
	className?: string;
}

/** The mode a click switches to: the next allowed mode after the current one. */
export function nextThemeMode(
	resolvedTheme: string | undefined,
	modes: readonly ThemeToggleMode[],
): ThemeToggleMode | undefined {
	if (modes.length < 2) return undefined;
	const index = modes.indexOf(resolvedTheme as ThemeToggleMode);
	return modes[(index + 1) % modes.length];
}

const ICON =
	"absolute size-4 transition-[rotate,scale,opacity] duration-200 ease-out motion-reduce:transition-none";

/**
 * The one light/dark switch of every app (SaaS header and sidebar, marketing
 * navbar, docs shell). A ghost icon button showing the mode it switches to:
 * a moon in light, a sun in dark. The icon follows the `dark` class on
 * `<html>`, so server HTML and the first client render match without a
 * mounted check; the cross-fade is off under `prefers-reduced-motion`.
 */
export function ThemeToggle({
	resolvedTheme,
	onThemeChange,
	modes,
	label,
	className,
}: ThemeToggleProps) {
	if (modes.length < 2) return null;
	return (
		<Button
			type="button"
			size="icon"
			variant="ghost"
			aria-label={label}
			className={cn("relative", className)}
			onClick={() => {
				const next = nextThemeMode(resolvedTheme, modes);
				if (next) onThemeChange(next);
			}}
		>
			<Moon
				aria-hidden
				className={cn(ICON, "dark:rotate-90 dark:scale-0 dark:opacity-0")}
			/>
			<Sun
				aria-hidden
				className={cn(
					ICON,
					"-rotate-90 scale-0 opacity-0 dark:rotate-0 dark:scale-100 dark:opacity-100",
				)}
			/>
		</Button>
	);
}
