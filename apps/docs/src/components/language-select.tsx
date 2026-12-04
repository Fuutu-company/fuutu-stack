"use client";

import type { Locale } from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import { hasMultipleLocales } from "@fuutu/i18n/locale-utils";
import { LocaleSwitcher as LocaleSwitcherMenu } from "@fuutu/ui";
import deFlag from "@iconify/icons-circle-flags/de";
import gbFlag from "@iconify/icons-circle-flags/gb";
import { Icon, type IconifyIcon } from "@iconify/react";
import type { LanguageSelectProps } from "fumadocs-ui/layouts/shared/slots/language-select";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useTransition } from "react";
import { setUserLocale } from "@/modules/shared/actions/locale";
import { usePathname, useRouter } from "@/navigation";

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
 * Fumadocs `slots.languageSelect.root`: the shared `@fuutu/ui` locale menu
 * instead of Fumadocs' popover. Switching persists the locale cookie and
 * keeps the current path under the new locale prefix (the built-in
 * `router.push` would be reverted by locale detection because it never sets
 * the cookie). The slot's `variant` and `children` (the language name) are
 * ignored so the trigger looks like the SaaS and marketing ones.
 */
export function LanguageSelect({ className }: LanguageSelectProps) {
	const locale = useLocale() as Locale;
	const router = useRouter();
	const pathname = usePathname();
	const t = useTranslations("nav");
	const [isPending, startTransition] = useTransition();

	useEffect(() => {
		document.documentElement.lang = locale;
	}, [locale]);

	if (!hasMultipleLocales()) return null;

	const handleChange = (next: string) => {
		startTransition(async () => {
			await setUserLocale(next as Locale);
			router.replace(pathname, { locale: next as Locale });
		});
	};

	return (
		<LocaleSwitcherMenu
			locales={LOCALE_OPTIONS}
			current={locale}
			onSelect={handleChange}
			labels={{ trigger: t("switchLanguage") }}
			pending={isPending}
			align="start"
			className={className}
		/>
	);
}
