import type { Metadata, MetadataRoute } from "next";
import type { ComponentType, ReactNode } from "react";

/** Marketing-app extension contract, filled in `src/app-marketing.tsx`; every field is optional. */

export type HomeSectionKey =
	| "hero"
	| "integrations"
	| "features"
	| "product-tour"
	| "security"
	| "pricing"
	| "faq"
	| "cta";

/** Rendered without props, in list order. */
export interface HomeSection<Key extends string = string> {
	key: Key;
	Component: ComponentType;
}

/** Applied in order `insert` → `replace` → `remove`. */
export interface AppHomeSections {
	/** `after` a kit or earlier app key, appended when omitted; an existing key throws. */
	insert?: readonly (HomeSection & {
		after?: HomeSectionKey | (string & Record<never, never>);
	})[];
	/** Swap a kit section's component; it keeps its position. */
	replace?: Partial<Record<HomeSectionKey, ComponentType>>;
	remove?: readonly HomeSectionKey[];
}

/** Kit pages set no `robots`, so an app value is the page's whole robots meta. */
export type AppPageMetadataFields = Pick<
	Metadata,
	"title" | "description" | "alternates" | "openGraph" | "twitter" | "robots"
>;

/**
 * Merged over the kit's `generateMetadata` result; `alternates`, `openGraph`
 * and `twitter` merge one level deep. A page-level `openGraph` replaces the
 * layout's (Next merges per top-level key), so repeat `images` if you set it.
 */
export type AppPageMetadata<
	Context extends { locale: string } = { locale: string },
> =
	| AppPageMetadataFields
	| ((
			context: Context,
	  ) => AppPageMetadataFields | Promise<AppPageMetadataFields>);

export interface SitemapRoute {
	/** Locale-free path: `""` (home), `/pricing`, `/blog/<slug>`. */
	path: string;
	locale: string;
	/** `page` = static kit route, `legal` = `/legal/<slug>`, `blog` = a post. */
	kind: "page" | "legal" | "blog";
	lastModified: string | Date;
	changeFrequency: NonNullable<
		MetadataRoute.Sitemap[number]["changeFrequency"]
	>;
	priority: number;
}

/** Unset values take the kit defaults for static pages. */
export interface AppSitemapRoute {
	/** Locale-free; the kit prefixes it per locale. */
	path: string;
	kind?: "page";
	lastModified?: string | Date;
	changeFrequency?: SitemapRoute["changeFrequency"];
	priority?: number;
}

export type SitemapRouteOverride = Partial<
	Pick<SitemapRoute, "lastModified" | "changeFrequency" | "priority">
>;

/** An object replaces each field it sets; a function gets the kit result and returns the final one. */
export type AppRobots =
	| Partial<MetadataRoute.Robots>
	| ((kit: MetadataRoute.Robots) => MetadataRoute.Robots);

/** `labelKey` is a full marketing translation key; external URLs need `external: true`. */
export interface AppNotFoundLink {
	href: string;
	labelKey: string;
	external?: boolean;
}

export interface AppMarketing {
	homeSections?: AppHomeSections;
	/** `Home` = home-page pricing section, `Page` = `/pricing` page. */
	PricingCards?: {
		Home?: ComponentType;
		Page?: ComponentType;
	};
	/** `legal` and `blogPost` apply to every page of that kind; their functions get `slug`. */
	metadata?: {
		home?: AppPageMetadata;
		pricing?: AppPageMetadata;
		blog?: AppPageMetadata;
		changelog?: AppPageMetadata;
		contact?: AppPageMetadata;
		legal?: AppPageMetadata<{ locale: string; slug: string }>;
		blogPost?: AppPageMetadata<{ locale: string; slug: string }>;
	};
	/** An object swaps the intro texts; a component replaces the whole header. */
	pricingHeader?:
		| ComponentType
		| {
				title?: ReactNode;
				description?: ReactNode;
		  };
	/** Rendered once in the layout body, inside the intl + theme providers. */
	LayoutSlot?: ComponentType<{ locale: string }>;
	/** Called per path and locale with the kit defaults; return overrides or `undefined`. */
	sitemap?: (route: SitemapRoute) => SitemapRouteOverride | undefined;
	/** Runs before `sitemap`; `true` drops the entry and its hreflang alternates. */
	sitemapExclude?: (route: SitemapRoute) => boolean;
	/** Listed per routable locale with hreflang alternates; a path the kit already lists throws. */
	sitemapRoutes?:
		| readonly AppSitemapRoute[]
		| (() => readonly AppSitemapRoute[]);
	robots?: AppRobots;
	notFoundLinks?: readonly AppNotFoundLink[];
}
