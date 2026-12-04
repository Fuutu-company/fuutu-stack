"use client";

import { config } from "@fuutu/config";
import { ThemeToggle as ThemeToggleButton } from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { useIsPreview } from "@/modules/shared/components/preview-frame";

/** The shared `@fuutu/ui` theme toggle, wired to next-themes and `config.theme`. */
export function ThemeToggle() {
	const t = useTranslations("navigation");
	const { resolvedTheme, setTheme: applyTheme } = useTheme();
	// Inside a `/design` preview the toggle is a demo and switches nothing.
	const inert = useIsPreview();
	const setTheme = (theme: string) => {
		if (!inert) applyTheme(theme);
	};
	return (
		<ThemeToggleButton
			resolvedTheme={resolvedTheme}
			onThemeChange={setTheme}
			modes={config.theme.modes}
			label={t("aria.toggleTheme")}
		/>
	);
}
