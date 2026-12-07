import { getRoutableLocales } from "@fuutu/i18n";
import { defaultLocale } from "../i18n/config";

/** `localePrefix: "as-needed"`: the default locale has no prefix; `base` is an origin or `""`. */
export function localeUrl(base: string, locale: string, path: string): string {
	if (locale === defaultLocale) return `${base}${path}`;
	return `${base}/${locale}${path}`;
}

/** One relative URL per routable locale plus `x-default`; `metadataBase` makes them absolute. */
export function languageAlternates(path: string): Record<string, string> {
	const languages: Record<string, string> = {};
	for (const locale of getRoutableLocales()) {
		languages[locale] = localeUrl("", locale, path) || "/";
	}
	languages["x-default"] = localeUrl("", defaultLocale, path) || "/";
	return languages;
}
