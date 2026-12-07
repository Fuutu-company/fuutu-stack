import { config } from "@fuutu/config";
import { getRoutableLocales } from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import type { Metadata } from "next";

export interface DocsMetadataOptions {
	/** `<title>` template, `%s` = the page title; OG / Twitter titles stay plain. */
	titleTemplate?: string;
	/** Absolute origin for `<link rel="canonical">`; unset: no canonical link. */
	canonicalBase?: string;
}

/** A page-level `openGraph` replaces the layout's wholesale, so these are repeated. */
function baseOpenGraph() {
	return {
		type: "website",
		siteName: `${config.app.name} Docs`,
	} as const;
}

function ogImage(url: string) {
	return [{ url, width: 1200, height: 630 }];
}

function localePath(locale: string, path: string): string {
	if (locale === i18nConfig.defaultLocale) return path || "/";
	return `/${locale}${path}`;
}

/** `undefined` while i18n is disabled (no locale has its own URL). */
export function hreflangLanguages(
	path: string,
): Record<string, string> | undefined {
	if (!i18nConfig.enabled) return undefined;
	return Object.fromEntries(
		getRoutableLocales().map((locale) => [locale, localePath(locale, path)]),
	);
}

export function docsPageMetadata(
	page: {
		title?: string;
		description?: string;
		locale: string;
		path: string;
		image: string;
	},
	options: DocsMetadataOptions | undefined,
): Metadata {
	const languages = hreflangLanguages(page.path);
	const canonical = options?.canonicalBase
		? `${options.canonicalBase.replace(/\/+$/, "")}${localePath(page.locale, page.path)}`
		: undefined;
	const alternates =
		canonical || languages
			? {
					...(canonical ? { canonical } : {}),
					...(languages ? { languages } : {}),
				}
			: undefined;

	return {
		title:
			options?.titleTemplate && page.title !== undefined
				? options.titleTemplate.replaceAll("%s", page.title)
				: page.title,
		description: page.description,
		...(alternates ? { alternates } : {}),
		openGraph: {
			...baseOpenGraph(),
			title: page.title,
			description: page.description,
			locale: page.locale,
			images: ogImage(page.image),
		},
		twitter: {
			card: "summary_large_image",
			title: page.title,
			description: page.description,
		},
	};
}

export function docsHomeMetadata(
	home: { title: string; description?: string; locale: string },
	options: DocsMetadataOptions | undefined,
): Metadata {
	const languages = hreflangLanguages("");
	const path = localePath(home.locale, "");
	// Relative canonicals resolve against `metadataBase` (`docsBaseUrl()`).
	const canonical = options?.canonicalBase
		? `${options.canonicalBase.replace(/\/+$/, "")}${path}`
		: path;

	return {
		title: home.title,
		description: home.description,
		alternates: { canonical, ...(languages ? { languages } : {}) },
		openGraph: {
			...baseOpenGraph(),
			title: home.title,
			description: home.description,
			locale: home.locale,
			images: ogImage("/og-image.png"),
		},
	};
}
