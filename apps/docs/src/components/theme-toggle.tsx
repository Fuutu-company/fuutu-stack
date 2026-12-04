"use client";

import { config } from "@fuutu/config";
import { ThemeToggle as ThemeToggleButton } from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";

/**
 * The shared `@fuutu/ui` theme toggle, wired to next-themes and
 * `config.theme`. Rendered by the docs shell (`DocsActions`) and, as
 * Fumadocs' `slots.themeSwitch`, by the home layout's navbar.
 */
export function ThemeToggle({ className }: { className?: string }) {
	const t = useTranslations("nav");
	const { resolvedTheme, setTheme } = useTheme();
	return (
		<ThemeToggleButton
			resolvedTheme={resolvedTheme}
			onThemeChange={setTheme}
			modes={config.theme.modes}
			label={t("toggleTheme")}
			className={className}
		/>
	);
}
