import type { LegalDocument, PostEntry } from "./index";
import { legalDocumentFrontmatterSchema } from "./legal-frontmatter";
import { missingCoverAltLocales } from "./post-cover";
import { postFrontmatterSchema } from "./post-frontmatter";

export interface AppContent {
	/** Kit posts to leave out everywhere; a hidden slug is free for `extraPosts`. */
	hidePosts?: readonly string[] | ((post: PostEntry) => boolean);
	/** A taken slug throws. */
	extraPosts?: readonly PostEntry[];
	/** Replaces the kit document with the same slug and locale; a new slug adds `/legal/<slug>`. */
	legal?: readonly LegalDocument[];
}

export type LegalRegistry = Record<string, Record<string, LegalDocument>>;

const LEGAL_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function applyAppLegal(
	kit: LegalRegistry,
	appLegal: readonly LegalDocument[] | undefined,
): LegalRegistry {
	const result: LegalRegistry = {};
	for (const [slug, byLocale] of Object.entries(kit)) {
		result[slug] = { ...byLocale };
	}
	const seen = new Set<string>();
	for (const entry of appLegal ?? []) {
		if (!LEGAL_SLUG.test(entry.slug)) {
			throw new Error(
				`appContent.legal: slug "${entry.slug}" must be lowercase letters, digits and dashes`,
			);
		}
		if (!entry.locale) {
			throw new Error(`appContent.legal: "${entry.slug}" has no locale`);
		}
		const key = `${entry.slug}:${entry.locale}`;
		if (seen.has(key)) {
			throw new Error(
				`appContent.legal: "${entry.slug}" (${entry.locale}) is listed twice`,
			);
		}
		seen.add(key);
		const bySlug = Object.hasOwn(result, entry.slug)
			? result[entry.slug]
			: undefined;
		result[entry.slug] = {
			...bySlug,
			[entry.locale]: {
				...entry,
				frontmatter: legalDocumentFrontmatterSchema.parse(entry.frontmatter),
			},
		};
	}
	return result;
}

/** A cover needs an alt text in every locale the post has a body for. */
function assertCoverAltPerLocale(post: PostEntry): void {
	const missing = missingCoverAltLocales(
		post.frontmatter.cover,
		Object.keys(post.bodies),
	);
	if (missing.length > 0) {
		throw new Error(
			`Post "${post.slug}": cover.alt has no text for ${missing.join(", ")}`,
		);
	}
}

export function applyAppContent(
	kitPosts: readonly PostEntry[],
	appContent: AppContent,
): readonly PostEntry[] {
	const { hidePosts } = appContent;
	const hidden =
		typeof hidePosts === "function"
			? hidePosts
			: (post: PostEntry) => hidePosts?.includes(post.slug) ?? false;

	const result = kitPosts.filter((post) => !hidden(post));
	const taken = new Set(result.map((post) => post.slug));
	for (const extra of appContent.extraPosts ?? []) {
		const post = {
			...extra,
			frontmatter: postFrontmatterSchema.parse(extra.frontmatter),
		};
		if (taken.has(post.slug)) {
			throw new Error(`appContent.extraPosts: slug "${post.slug}" is taken`);
		}
		taken.add(post.slug);
		result.push(post);
	}
	for (const post of result) assertCoverAltPerLocale(post);
	return Object.freeze(
		result.sort(
			(a, b) =>
				new Date(b.frontmatter.publishedAt).getTime() -
				new Date(a.frontmatter.publishedAt).getTime(),
		),
	);
}
