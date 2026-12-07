import { z } from "zod";
import { appChangelog } from "./app-changelog";
import { isoDate } from "./iso-date";

/**
 * Changelog frontmatter without the TSX bodies, for servers, MCP tools and feeds.
 * Entries are app-owned (`./app-changelog.ts`); `draft: true` keeps one unreleased.
 */

export interface ChangelogFrontmatter {
	title: string;
	publishedAt: string; // ISO date
	version?: string;
	description?: string;
	/** Unreleased: hidden from `changelogMeta` and the changelog page. */
	draft?: boolean;
}

export interface ChangelogMeta {
	slug: string;
	frontmatter: ChangelogFrontmatter;
}

export const changelogFrontmatterSchema = z.object({
	title: z.string().min(1),
	publishedAt: isoDate,
	version: z.string().optional(),
	description: z.string().optional(),
	draft: z.boolean().optional(),
});

/** Every entry, drafts included, newest first. */
const allChangelogMeta: readonly ChangelogMeta[] = Object.freeze(
	[...appChangelog]
		.map(({ slug, frontmatter }) => ({
			slug,
			frontmatter: changelogFrontmatterSchema.parse(frontmatter),
		}))
		.sort(
			(a, b) =>
				new Date(b.frontmatter.publishedAt).getTime() -
				new Date(a.frontmatter.publishedAt).getTime(),
		),
);

export const changelogMeta: readonly ChangelogMeta[] = Object.freeze(
	allChangelogMeta.filter((entry) => !entry.frontmatter.draft),
);

export const changelogDraftMeta: readonly ChangelogMeta[] = Object.freeze(
	allChangelogMeta.filter((entry) => entry.frontmatter.draft === true),
);
