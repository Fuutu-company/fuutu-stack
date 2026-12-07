export interface LegalLinkOptions {
	/** Marketing site base URL (`NEXT_PUBLIC_MARKETING_URL`); unset → no links. */
	marketingUrl: string | undefined;
	locale: string;
	defaultLocale: string;
}

/** The default locale has no prefix (`localePrefix: "as-needed"`). */
export function legalPageUrl(
	slug: string,
	{ marketingUrl, locale, defaultLocale }: LegalLinkOptions,
): string | null {
	if (!marketingUrl) return null;
	const base = marketingUrl.replace(/\/+$/, "");
	const prefix = locale === defaultLocale ? "" : `/${locale}`;
	return `${base}${prefix}/legal/${slug}`;
}

/** Privacy and imprint links (§ 5 DDG: reachable from every page). */
export function legalLinks(
	options: LegalLinkOptions & { enabled: boolean },
): { privacy: string; imprint: string } | null {
	if (!options.enabled) return null;
	const privacy = legalPageUrl("privacy", options);
	const imprint = legalPageUrl("imprint", options);
	return privacy && imprint ? { privacy, imprint } : null;
}

export function marketingHomeUrl({
	marketingUrl,
	locale,
	defaultLocale,
}: LegalLinkOptions): string | null {
	if (!marketingUrl) return null;
	const base = marketingUrl.replace(/\/+$/, "");
	return locale === defaultLocale ? `${base}/` : `${base}/${locale}`;
}
