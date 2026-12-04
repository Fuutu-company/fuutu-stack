import { getPostCoverAlt, type PostCover } from "@fuutu/content";
import { cn } from "@fuutu/utils/cn";
import Image from "next/image";

interface PostCoverImageProps {
	cover: PostCover;
	locale: string;
	/** `sizes` for the responsive srcset — the rendered width per breakpoint. */
	sizes: string;
	/** Above the fold (post hero, likely LCP): load eagerly with high priority. */
	eager?: boolean;
	className?: string;
}

/**
 * A post's cover at a fixed 16:9 frame (`object-cover`), so every card and
 * hero has the same shape whatever the source size. A muted surface — or
 * the post's `blurDataUrl`, blurred — shows until the image has loaded.
 */
export function PostCoverImage({
	cover,
	locale,
	sizes,
	eager = false,
	className,
}: PostCoverImageProps) {
	return (
		<div
			data-slot="post-cover"
			className={cn(
				"relative aspect-video overflow-hidden bg-muted",
				className,
			)}
		>
			<Image
				src={cover.src}
				alt={getPostCoverAlt(cover, locale)}
				fill
				sizes={sizes}
				loading={eager ? "eager" : "lazy"}
				fetchPriority={eager ? "high" : "auto"}
				placeholder={cover.blurDataUrl ? "blur" : "empty"}
				blurDataURL={cover.blurDataUrl}
				// The optimizer does not rasterize SVG; serve it as authored.
				unoptimized={cover.src.toLowerCase().endsWith(".svg")}
				className="object-cover"
			/>
		</div>
	);
}
