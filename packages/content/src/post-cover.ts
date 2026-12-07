import { z } from "zod";

/**
 * Post cover. `src` must be local under `public/` (no remote URL, so no CSP
 * change and the OG route can read it); `alt` is needed for every body locale.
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

/** Requested → `en` → first. */
export function getPostCoverAlt(cover: PostCover, locale: string): string {
	const { alt } = cover;
	return (
		(Object.hasOwn(alt, locale) ? alt[locale] : undefined) ??
		alt.en ??
		Object.values(alt)[0] ??
		""
	);
}

export function missingCoverAltLocales(
	cover: PostCover | undefined,
	bodyLocales: readonly string[],
): string[] {
	if (!cover) return [];
	return bodyLocales.filter((locale) => !Object.hasOwn(cover.alt, locale));
}
