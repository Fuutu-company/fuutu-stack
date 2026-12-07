import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { i18nConfig } from "../../../packages/i18n/config";

export const LOCALES: readonly string[] = Object.keys(i18nConfig.locales);
export const DEFAULT_LOCALE: string = i18nConfig.defaultLocale;
export const OTHER_LOCALES: readonly string[] = LOCALES.filter(
	(locale) => locale !== DEFAULT_LOCALE,
);

export const localeLabel = (locale: string): string =>
	(i18nConfig.locales as Record<string, { label: string }>)[locale]?.label ??
	locale;

export const localePrefix = (locale: string): string =>
	locale === DEFAULT_LOCALE ? "" : `/${locale}`;

export function readHomeMessages(locale: string): {
	home: { hero: { screenshotAlt: string } };
} {
	const file = resolve(
		__dirname,
		`../../../packages/i18n/translations/${locale}/marketing/home.json`,
	);
	return JSON.parse(readFileSync(file, "utf-8"));
}
