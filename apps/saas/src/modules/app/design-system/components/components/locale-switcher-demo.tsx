"use client";

import { LocaleSwitcher } from "@fuutu/ui";
import { LOCALE_OPTIONS } from "@shared/components/locale-switcher";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

/** The shared locale menu with local state: picking a language here does not switch the app. */
export function LocaleSwitcherDemo() {
	const t = useTranslations("navigation");
	const [current, setCurrent] = useState<string>(useLocale());
	return (
		<LocaleSwitcher
			locales={LOCALE_OPTIONS}
			current={current}
			onSelect={setCurrent}
			labels={{ trigger: t("aria.switchLanguage") }}
		/>
	);
}
