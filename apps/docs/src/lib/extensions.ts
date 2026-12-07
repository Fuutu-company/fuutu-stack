import type { InferPageType } from "fumadocs-core/source";
import type { DocsSlots } from "fumadocs-ui/layouts/docs";
import type { MDXComponents } from "mdx/types";
import type { MetadataRoute } from "next";
import type { ImageResponse } from "next/og";
import type { ComponentType } from "react";
import type { DocsMetadataOptions } from "./page-metadata";
import type { source } from "./source";

export type { AppDocsSource, CodeTheme } from "./docs-source-config";
export type { DocsMetadataOptions } from "./page-metadata";

export type OgImageFont = NonNullable<
	NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"]
>[number];

export type DocsPage = InferPageType<typeof source>;

export interface DocsSitemapRoute {
	path: string;
	locale: string;
	kind: "home" | "page";
	page?: DocsPage;
	lastModified: string | Date;
	changeFrequency: NonNullable<
		MetadataRoute.Sitemap[number]["changeFrequency"]
	>;
	priority: number;
}

export type DocsSitemapOverride = Partial<
	Pick<DocsSitemapRoute, "lastModified" | "changeFrequency" | "priority">
>;

/** An object replaces each field it sets; a function gets the kit result and returns the final one. */
export type AppRobots =
	| Partial<MetadataRoute.Robots>
	| ((kit: MetadataRoute.Robots) => MetadataRoute.Robots);

/** Docs-app extension contract, filled in `src/app-docs.tsx`; every field is optional. */
export interface AppDocs {
	/** Extra or overriding MDX components; per-page overrides still win. */
	mdxComponents?: MDXComponents;
	SidebarBanner?: ComponentType<{ locale: string }>;
	/** fumadocs layout slot replacements; slot components must be client components. */
	layoutSlots?: Partial<DocsSlots>;
	/** Rendered after the kit page actions on MDX and OpenAPI pages alike. */
	PageActions?: ComponentType<{
		url: string;
		markdownUrl: string;
		locale: string;
	}>;
	/** "Open in GitHub" target: `null` hides it everywhere, a function per page. */
	sourceUrl?: ((page: DocsPage) => string | null) | null;
	processMarkdown?: (
		markdown: string,
		page: DocsPage,
	) => string | Promise<string>;
	metadata?: DocsMetadataOptions;
	/** `Image` renders via `next/og` (inline styles, no Tailwind); `url` points `og:image` elsewhere. */
	ogImage?: {
		Image?: ComponentType<{
			page: DocsPage;
			title?: string;
			description?: string;
			site: string;
		}>;
		url?: (page: DocsPage) => string;
		fonts?:
			| readonly OgImageFont[]
			| (() => readonly OgImageFont[] | Promise<readonly OgImageFont[]>);
	};
	/** Called per path and locale with the kit defaults; return overrides or `undefined`. */
	sitemap?: (route: DocsSitemapRoute) => DocsSitemapOverride | undefined;
	robots?: AppRobots;
	/** Docs home content inside the kit home layout. */
	Home?: ComponentType<{ locale: string }>;
}
