import { i18nConfig } from "@fuutu/i18n/config";
import type { Metadata } from "next";
import type { AppPageMetadata } from "./extensions";
import { languageAlternates, localeUrl } from "./locale-url";

/** Drops `undefined` fields so a spread keeps the base value. */
export function definedFields<T extends object>(value: T): Partial<T> {
	return Object.fromEntries(
		Object.entries(value).filter(([, v]) => v !== undefined),
	) as Partial<T>;
}

const OG_IMAGE = { url: "/og-image.png", width: 1200, height: 630 };

export type PageOgImage = { url: string; alt?: string };

/**
 * Kit SEO metadata for a page: title, description, canonical, hreflang and
 * Open Graph. A page-level `openGraph` replaces the layout's, so the share
 * image is repeated here. Pass `ogImage: false` when the route has its own
 * `opengraph-image` file; build own image URLs with `localeUrl` (a
 * `/<default locale>/…` path would redirect).
 */
export function pageMetadata({
	locale,
	path,
	title,
	description,
	ogImage = true,
}: {
	locale: string;
	path: string;
	title: string | { absolute: string };
	description?: string;
	ogImage?: boolean | PageOgImage;
}): Metadata {
	const url = localeUrl("", locale, path) || "/";
	const plainTitle = typeof title === "string" ? title : title.absolute;
	const own = typeof ogImage === "object" ? ogImage : null;
	return {
		title,
		...(description === undefined ? {} : { description }),
		alternates: {
			canonical: url,
			...(i18nConfig.enabled ? { languages: languageAlternates(path) } : {}),
		},
		openGraph: {
			url,
			title: plainTitle,
			...(description === undefined ? {} : { description }),
			locale,
			...(own
				? {
						images: [
							{
								url: own.url,
								width: OG_IMAGE.width,
								height: OG_IMAGE.height,
								...(own.alt === undefined ? {} : { alt: own.alt }),
							},
						],
					}
				: ogImage
					? { images: [OG_IMAGE] }
					: {}),
		},
		...(own
			? { twitter: { card: "summary_large_image", images: [own.url] } }
			: {}),
	};
}

/** Merges `appMarketing.metadata` over the kit page metadata. */
export async function withAppMetadata<
	Context extends { locale: string } = { locale: string },
>(
	kit: Metadata,
	app: AppPageMetadata<Context> | undefined,
	locale: string,
	context?: Omit<Context, "locale">,
): Promise<Metadata> {
	if (!app) return kit;
	const extra = definedFields(
		typeof app === "function"
			? await app({ ...context, locale } as Context)
			: app,
	);
	const merged: Metadata = { ...kit, ...extra };
	if (kit.alternates && extra.alternates) {
		merged.alternates = { ...kit.alternates, ...extra.alternates };
	}
	if (kit.openGraph && extra.openGraph) {
		merged.openGraph = {
			...kit.openGraph,
			...extra.openGraph,
		} as Metadata["openGraph"];
		// `images: []` drops the kit image so an app `opengraph-image` file applies.
		const images = extra.openGraph.images;
		if (Array.isArray(images) && images.length === 0 && merged.openGraph) {
			const { images: _dropped, ...rest } = merged.openGraph;
			merged.openGraph = rest as Metadata["openGraph"];
		}
	}
	if (kit.twitter && extra.twitter) {
		merged.twitter = {
			...kit.twitter,
			...extra.twitter,
		} as Metadata["twitter"];
	}
	return merged;
}
