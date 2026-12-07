import { posts } from "@fuutu/content";

/** Newest post the app actually serves (`appContent` applied); `undefined` when the blog is empty. */
export const FIRST_POST_SLUG: string | undefined = posts.find(
	(post) => !post.frontmatter.draft,
)?.slug;

export const NO_PUBLISHED_POST =
	"no published blog post (@fuutu/content posts after appContent)";
