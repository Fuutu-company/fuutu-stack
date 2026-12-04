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
import { usePathname, useRouter } from "@/navigation";
import { setUserLocale } from "../actions/locale";

// `Record<Locale, …>` forces a flag for every enabled locale; the `Partial`
// intersection keeps flags of dormant locales so re-enabling is config-only.
const FLAG_ICONS: Record<Locale, IconifyIcon> &
	Partial<Record<string, IconifyIcon>> = {
	en: gbFlag,
	de: deFlag,
};

/** Enabled locales with their own-language label and flag. */
const LOCALE_OPTIONS = (Object.keys(i18nConfig.locales) as Locale[]).map(
	(value) => ({
		value,
		label: i18nConfig.locales[value].label,
		icon: <Icon icon={FLAG_ICONS[value] ?? gbFlag} className="size-4" />,
	}),
);

/**
 * The shared `@fuutu/ui` locale menu. Switching stays URL-based for SEO: the
 * next-intl router moves to the same page under the new locale prefix (the
 * cookie only keeps the choice for the next visit).
 */
export function LocaleSwitcher() {
	const locale = useLocale() as Locale;
	const router = useRouter();
	const pathname = usePathname();
	const [isPending, startTransition] = useTransition();
	const t = useTranslations("nav");

	const handleLocaleChange = (newLocale: string) => {
		startTransition(async () => {
			await setUserLocale(newLocale as Locale);
			router.replace(pathname, { locale: newLocale as Locale });
		});
	};

	if (!hasMultipleLocales()) return null;

	return (
		<LocaleSwitcherMenu
			locales={LOCALE_OPTIONS}
			current={locale}
			onSelect={handleLocaleChange}
			labels={{ trigger: t("switchLanguage") }}
			pending={isPending}
		/>
	);
}
