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

// `Partial` keeps flags of dormant locales so re-enabling is config-only.
const FLAG_ICONS: Record<Locale, IconifyIcon> &
	Partial<Record<string, IconifyIcon>> = {
	en: gbFlag,
	de: deFlag,
};

const LOCALE_OPTIONS = (Object.keys(i18nConfig.locales) as Locale[]).map(
	(value) => ({
		value,
		label: i18nConfig.locales[value].label,
		icon: <Icon icon={FLAG_ICONS[value] ?? gbFlag} className="size-4" />,
	}),
);

/**
 * Replaces the fumadocs popover: its `router.push` never sets the locale
 * cookie, so locale detection would revert the switch.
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
			className={className}
		/>
	);
}
