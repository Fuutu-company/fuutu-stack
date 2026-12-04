"use client";

import { Button } from "@fuutu/ui";
import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { useIsPreview } from "@/modules/shared/components/preview-frame";

export function ThemeToggle() {
	const t = useTranslations("navigation");
	const { theme, setTheme } = useTheme();
	const inert = useIsPreview();
	return (
		<Button
			variant="ghost"
			size="icon"
			onClick={() => {
				if (inert) return;
				setTheme(theme === "dark" ? "light" : "dark");
			}}
			aria-label={t("aria.toggleTheme")}
		>
			<Sun className="size-4 dark:hidden" />
			<Moon className="hidden size-4 dark:block" />
		</Button>
	);
}
