"use client";

import { config } from "@fuutu/config";
import { ThemeToggle as ThemeToggleButton } from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";

/** The shared `@fuutu/ui` theme toggle, wired to next-themes and `config.theme`. */
export function ThemeToggle() {
	const t = useTranslations("navigation");
	const { resolvedTheme, setTheme } = useTheme();
	return (
		<ThemeToggleButton
			resolvedTheme={resolvedTheme}
			onThemeChange={setTheme}
			modes={config.theme.modes}
			label={t("aria.toggleTheme")}
		/>
	);
}
