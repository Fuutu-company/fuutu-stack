"use client";

import { useTranslations } from "next-intl";
import { AppShellPreview } from "./app-shell-preview";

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
