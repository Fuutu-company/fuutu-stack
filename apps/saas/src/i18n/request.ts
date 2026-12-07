import { getMessagesForLocale, type Locale } from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

export async function getUserLocale(): Promise<Locale> {
	// cookies() throws outside request scope (build, metadata-image routes).
	try {
		const cookieStore = await cookies();
		return (
			(cookieStore.get(i18nConfig.localeCookieName)?.value as Locale) ||
			i18nConfig.defaultLocale
		);
	} catch {
		return i18nConfig.defaultLocale;
	}
}

export default getRequestConfig(async ({ requestLocale }) => {
	// No [locale] segment: the locale comes from the switcher's cookie.
	let locale = await getUserLocale();
	let requested: Locale | undefined;
	try {
		requested = (await requestLocale) as Locale | undefined;
	} catch {
		requested = undefined;
	}
	if (requested) {
		locale = requested;
	}

	if (!locale) {
		locale = await getUserLocale();
	}

	if (
		!(Object.keys(i18nConfig.locales).includes(locale) && i18nConfig.enabled)
	) {
		locale = i18nConfig.defaultLocale as Locale;
	}

	const messages = await getMessagesForLocale(locale, "saas");

	return {
		locale,
		messages,
	};
});
