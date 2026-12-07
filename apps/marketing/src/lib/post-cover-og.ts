import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import type { PostCover } from "@fuutu/content";
import { createLogger } from "@fuutu/logs";

const log = createLogger({ scope: "blog-og" });

const OG_MIME_TYPES: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
};

/** `null` (unsupported format, path outside `public/`, unreadable file): render the generated card. */
export async function loadPostCoverForOg(
	cover: PostCover | undefined,
): Promise<string | null> {
	if (!cover) return null;
	const mime = OG_MIME_TYPES[extname(cover.src).toLowerCase()];
	if (!mime) return null;
	const publicDir = resolve(process.cwd(), "public");
	const file = resolve(join(publicDir, cover.src));
	if (!file.startsWith(publicDir + sep)) {
		log.warn("Post cover is outside public/; using the generated OG card", {
			src: cover.src,
		});
		return null;
	}
	try {
		const bytes = await readFile(file);
		return `data:${mime};base64,${bytes.toString("base64")}`;
	} catch (error) {
		log.warn("Post cover not readable; using the generated OG card", {
			src: cover.src,
			error: error instanceof Error ? error.message : String(error),
		});
		return null;
	}
}
