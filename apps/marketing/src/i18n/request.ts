import { getMessagesForLocale, type Locale } from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

export async function getUserLocale(): Promise<Locale> {
	// cookies() throws outside request scope (build time, metadata-image routes).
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
	// Outside request scope reading requestLocale throws; treat that as "no locale".
	let locale: Locale | undefined;
	try {
		locale = (await requestLocale) as Locale | undefined;
	} catch {
		locale = undefined;
	}

	if (!locale) {
		locale = await getUserLocale();
	}

	if (
		!(Object.keys(i18nConfig.locales).includes(locale) && i18nConfig.enabled)
	) {
		locale = i18nConfig.defaultLocale as Locale;
	}

	const messages = await getMessagesForLocale(locale, "marketing");

	return {
		locale,
		messages,
	};
});
