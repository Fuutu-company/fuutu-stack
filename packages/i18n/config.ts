/**
 * i18n configuration: enable or disable a language by its entry in `locales`.
 * A removed locale stays dormant (stored preferences resolve, not routable).
 * Docs: i18n/add-locale
 */
export const i18nConfig = {
	enabled: true,
	locales: {
		en: {
			currency: "USD",
			label: "English",
			dateFormat: "MM/DD/YYYY",
			direction: "ltr",
		},
		de: {
			currency: "EUR",
			label: "Deutsch",
			dateFormat: "DD.MM.YYYY",
			direction: "ltr",
			fallbackLocale: "en",
		},
	},
	defaultLocale: "en",
	defaultCurrency: "USD",
	localeCookieName: "NEXT_LOCALE",
} as const;

export type I18nConfig = typeof i18nConfig;
export type LocaleConfig =
	(typeof i18nConfig.locales)[keyof typeof i18nConfig.locales];
