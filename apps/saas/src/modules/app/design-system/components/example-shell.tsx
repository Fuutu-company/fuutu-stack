"use client";

import { useTranslations } from "next-intl";
import { AppShellPreview } from "./app-shell-preview";

/**
 * The real app shell on the personal dashboard route: what every page of
 * the product sits in. Only the page area is a placeholder.
 */
export function ExampleShell() {
	const t = useTranslations("designSystem.example");

	return (
		<AppShellPreview pathname="/dashboard" label={t("frameLabel")}>
			<div className="flex h-80 items-center justify-center rounded-2xl border border-dashed p-6 text-center text-muted-foreground text-sm">
				{t("placeholder")}
			</div>
		</AppShellPreview>
	);
}
