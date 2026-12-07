import type { ComponentType } from "react";
import { appChangelogBodies } from "./app-changelog-bodies";
import { appContent } from "./app-content";
import {
	type ChangelogFrontmatter,
	changelogDraftMeta,
	changelogMeta,
} from "./changelog-meta";
import { applyAppContent, applyAppLegal } from "./content-extensions";
import ImprintDe, {
	frontmatter as imprintDeFrontmatter,
} from "./legal/imprint.de";
import ImprintEn, {
	frontmatter as imprintEnFrontmatter,
} from "./legal/imprint.en";
import PrivacyDe, {
	frontmatter as privacyDeFrontmatter,
} from "./legal/privacy.de";
import PrivacyEn, {
	frontmatter as privacyEnFrontmatter,
} from "./legal/privacy.en";
import TermsDe, { frontmatter as termsDeFrontmatter } from "./legal/terms.de";
import TermsEn, { frontmatter as termsEnFrontmatter } from "./legal/terms.en";
import { legalDocumentFrontmatterSchema } from "./legal-frontmatter";
import type { PostCover } from "./post-cover";
import { postFrontmatterSchema } from "./post-frontmatter";
import WelcomePost, {
	frontmatter as welcomeFrontmatter,
} from "./posts/welcome";
import WelcomePostDe from "./posts/welcome.de";

/**
 * Typed content collections for the marketing site, as `.tsx` modules (Edge-friendly).
 * Docs: content
 */

export interface PostFrontmatter {
	title: string;
	description?: string;
	publishedAt: string; // ISO date
	draft?: boolean;
	authors?: string[];
	tags?: string[];
	cover?: PostCover;
	/** Per-locale title and description; missing locales show the canonical text. */
	translations?: Record<string, { title: string; description?: string }>;
}

export {
	type ChangelogFrontmatter,
	type ChangelogMeta,
	changelogDraftMeta,
	changelogFrontmatterSchema,
	changelogMeta,
} from "./changelog-meta";

export interface PostEntry {
	slug: string;
	frontmatter: PostFrontmatter;
	/** Fallback: requested → "en" → first. */
	bodies: Record<string, ComponentType>;
}

export interface ChangelogEntry {
	slug: string;
	frontmatter: ChangelogFrontmatter;
	bodies: Record<string, ComponentType>;
}

export interface LegalDocumentFrontmatter {
	title: string;
	updatedAt: string;
}

export interface LegalDocument {
	slug: string;
	locale: string;
	frontmatter: LegalDocumentFrontmatter;
	body: ComponentType;
}

export { legalDocumentFrontmatterSchema } from "./legal-frontmatter";
export {
	getPostCoverAlt,
	type PostCover,
	postCoverSchema,
} from "./post-cover";
export { postFrontmatterSchema } from "./post-frontmatter";

function resolveBody(
	bodies: Record<string, ComponentType>,
	locale: string,
): ComponentType {
	const resolved =
		(Object.hasOwn(bodies, locale) ? bodies[locale] : undefined) ??
		bodies.en ??
		Object.values(bodies)[0];
	if (!resolved) throw new Error("Content entry has no body components");
	return resolved;
}

const kitPosts: PostEntry[] = [
	{
		slug: "welcome",
		frontmatter: postFrontmatterSchema.parse(welcomeFrontmatter),
		bodies: { en: WelcomePost, de: WelcomePostDe },
	},
];

/** Blog posts, newest first, with `appContent` (`./app-content.ts`) applied. */
export const posts: readonly PostEntry[] = applyAppContent(
	kitPosts,
	appContent,
);

const CHANGELOG_BODIES = appChangelogBodies;

for (const { slug } of changelogDraftMeta) {
	if (!Object.hasOwn(CHANGELOG_BODIES, slug)) {
		throw new Error(`Changelog draft "${slug}" has no bodies`);
	}
}

/** Released entries, newest first; drafts are left out. */
export const changelog: readonly ChangelogEntry[] = Object.freeze(
	changelogMeta.map(({ slug, frontmatter }) => {
		const bodies = Object.hasOwn(CHANGELOG_BODIES, slug)
			? CHANGELOG_BODIES[slug]
			: undefined;
		if (!bodies) throw new Error(`Changelog entry "${slug}" has no bodies`);
		return { slug, frontmatter, bodies };
	}),
);

const KIT_LEGAL_REGISTRY: Record<string, Record<string, LegalDocument>> = {
	privacy: {
		en: {
			slug: "privacy",
			locale: "en",
			frontmatter: legalDocumentFrontmatterSchema.parse(privacyEnFrontmatter),
			body: PrivacyEn,
		},
		de: {
			slug: "privacy",
			locale: "de",
			frontmatter: legalDocumentFrontmatterSchema.parse(privacyDeFrontmatter),
			body: PrivacyDe,
		},
	},
	terms: {
		en: {
			slug: "terms",
			locale: "en",
			frontmatter: legalDocumentFrontmatterSchema.parse(termsEnFrontmatter),
			body: TermsEn,
		},
		de: {
			slug: "terms",
			locale: "de",
			frontmatter: legalDocumentFrontmatterSchema.parse(termsDeFrontmatter),
			body: TermsDe,
		},
	},
	imprint: {
		en: {
			slug: "imprint",
			locale: "en",
			frontmatter: legalDocumentFrontmatterSchema.parse(imprintEnFrontmatter),
			body: ImprintEn,
		},
		de: {
			slug: "imprint",
			locale: "de",
			frontmatter: legalDocumentFrontmatterSchema.parse(imprintDeFrontmatter),
			body: ImprintDe,
		},
	},
};

/** Legal documents per slug and locale, with `appContent.legal` applied. */
const LEGAL_REGISTRY = applyAppLegal(KIT_LEGAL_REGISTRY, appContent.legal);

export const legal: readonly LegalDocument[] = Object.freeze(
	Object.values(LEGAL_REGISTRY).flatMap((byLocale) => Object.values(byLocale)),
);

export function getLegalDocument(
	slug: string,
	locale = "en",
): LegalDocument | undefined {
	const bySlug = Object.hasOwn(LEGAL_REGISTRY, slug)
		? LEGAL_REGISTRY[slug]
		: undefined;
	if (!bySlug) return undefined;
	return (
		(Object.hasOwn(bySlug, locale) ? bySlug[locale] : undefined) ?? bySlug.en
	);
}

export function getPost(slug: string): PostEntry | undefined {
	return posts.find((p) => p.slug === slug);
}

export function getChangelogEntry(slug: string): ChangelogEntry | undefined {
	return changelog.find((c) => c.slug === slug);
}

export function getPostText(
	entry: PostEntry,
	locale: string,
): { title: string; description?: string } {
	const { translations, title, description } = entry.frontmatter;
	const own =
		translations && Object.hasOwn(translations, locale)
			? translations[locale]
			: undefined;
	if (own) return own;
	return description === undefined ? { title } : { title, description };
}

export function getPostBody(entry: PostEntry, locale: string): ComponentType {
	return resolveBody(entry.bodies, locale);
}

export function getChangelogBody(
	entry: ChangelogEntry,
	locale: string,
): ComponentType {
	return resolveBody(entry.bodies, locale);
}
