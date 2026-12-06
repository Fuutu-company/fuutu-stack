"use client";

import type { Locale } from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import { hasMultipleLocales } from "@fuutu/i18n/locale-utils";
import { LocaleSwitcher as LocaleSwitcherMenu } from "@fuutu/ui";
import deFlag from "@iconify/icons-circle-flags/de";
import gbFlag from "@iconify/icons-circle-flags/gb";
import { Icon, type IconifyIcon } from "@iconify/react";
import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { setUserLocale } from "../actions/locale";
import { useIsPreview } from "./preview-frame";

// `Record<Locale, …>` forces a flag for every enabled locale; the `Partial`
// intersection keeps flags of dormant locales so re-enabling is config-only.
const FLAG_ICONS: Record<Locale, IconifyIcon> &
	Partial<Record<string, IconifyIcon>> = {
	en: gbFlag,
	de: deFlag,
};

/** Enabled locales with their own-language label and flag. */
export const LOCALE_OPTIONS = (Object.keys(i18nConfig.locales) as Locale[]).map(
	(value) => ({
		value,
		label: i18nConfig.locales[value].label,
		icon: <Icon icon={FLAG_ICONS[value] ?? gbFlag} className="size-4" />,
	}),
);

/** The shared `@fuutu/ui` locale menu; switching sets the locale cookie and reloads. */
export function LocaleSwitcher() {
	const locale = useLocale() as Locale;
	const t = useTranslations("navigation");
	const [isPending, startTransition] = useTransition();
	const inert = useIsPreview();

	const handleLocaleChange = (newLocale: string) => {
		if (inert) return;
		startTransition(async () => {
			await setUserLocale(newLocale as Locale);
			window.location.reload();
		});
	};

	if (!hasMultipleLocales()) return null;

	return (
		<LocaleSwitcherMenu
			locales={LOCALE_OPTIONS}
			current={locale}
			onSelect={handleLocaleChange}
			labels={{ trigger: t("aria.switchLanguage") }}
			pending={isPending}
		/>
	);
}
