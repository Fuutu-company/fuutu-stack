import { frontmatter as example } from "./changelog/example.meta";
import type { ChangelogMeta } from "./changelog-meta";

/**
 * App-owned: the kit never changes this file after release. Your changelog
 * frontmatter (any order); bodies go in `./app-changelog-bodies.tsx`.
 * Docs: updates/app-releases
 */
export const appChangelog: readonly ChangelogMeta[] = [
	{ slug: "example", frontmatter: example },
];
