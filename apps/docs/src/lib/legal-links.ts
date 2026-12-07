import { config } from "@fuutu/config";
import { env } from "@fuutu/env/docs";
import { i18nConfig } from "@fuutu/i18n/config";
import { legalLinks } from "@fuutu/utils/legal-links";

/** `null` when legal pages are off or no marketing URL is configured. */
export function getLegalLinks(locale: string) {
	return legalLinks({
		marketingUrl: env.NEXT_PUBLIC_MARKETING_URL,
		locale,
		defaultLocale: i18nConfig.defaultLocale,
		enabled: config.features.legalPages,
	});
}
