import { z } from "zod";

/**
 * Optional cover image of a post — shown as the card image on the blog
 * list, as the hero on the post page and in the post's OG image.
 *
 * - `src`: a path under the marketing app's `public/` (e.g.
 *   `/blog/welcome-cover.png`). Local only — no remote URLs, so the image
 *   needs no `images.remotePatterns` or CSP change and the OG route can
 *   read it from disk. PNG/JPEG also appear in the OG image; other formats
 *   keep the generated OG card.
 * - `alt`: alt text per locale. `en` is required (the canonical fallback);
 *   every locale the post has a body for needs its own entry.
 * - `credit`: optional image credit, shown under the hero.
 * - `blurDataUrl`: optional tiny `data:image/…` preview shown blurred
 *   while the image loads; without it a muted surface is the placeholder.
 */
export interface PostCover {
	src: string;
	alt: Record<string, string>;
	credit?: string;
	blurDataUrl?: string;
}

const COVER_SRC =
	/^\/(?!\/)(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:png|jpe?g|webp|avif|svg)$/i;

export const postCoverSchema = z.object({
	src: z.string().regex(COVER_SRC, {
		message:
			"must be a local path under public/ ending in .png, .jpg, .jpeg, .webp, .avif or .svg",
	}),
	alt: z
		.record(z.string(), z.string().trim().min(1))
		.refine((alt) => Object.hasOwn(alt, "en"), {
			message: "needs an en alt text (the canonical fallback)",
		}),
	credit: z.string().trim().min(1).optional(),
	blurDataUrl: z
		.string()
		.regex(/^data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+$/, {
			message: "must be a base64 data:image/… URL",
		})
		.optional(),
});

/** Alt text for `locale` — requested → `en` → first. */
export function getPostCoverAlt(cover: PostCover, locale: string): string {
	const { alt } = cover;
	return (
		(Object.hasOwn(alt, locale) ? alt[locale] : undefined) ??
		alt.en ??
		Object.values(alt)[0] ??
		""
	);
}

/** Locales the post has a body for but its cover has no alt text for. */
export function missingCoverAltLocales(
	cover: PostCover | undefined,
	bodyLocales: readonly string[],
): string[] {
	if (!cover) return [];
	return bodyLocales.filter((locale) => !Object.hasOwn(cover.alt, locale));
}
