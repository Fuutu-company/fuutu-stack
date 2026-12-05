"use client";

import { config } from "@fuutu/config";
import { ThemeToggle } from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";

/** The shared theme toggle, live: it switches this page like the header's. */
export function ThemeToggleDemo() {
	const t = useTranslations();
	const { resolvedTheme, setTheme } = useTheme();
	return (
		<div className="flex items-center gap-3">
			<ThemeToggle
				resolvedTheme={resolvedTheme}
				onThemeChange={setTheme}
				modes={config.theme.modes}
				label={t("navigation.aria.toggleTheme")}
			/>
			<p className="text-muted-foreground text-sm">
				{t("designSystem.components.display.themeToggle.caption")}
			</p>
		</div>
	);
}
