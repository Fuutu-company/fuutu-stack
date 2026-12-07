import { getPostCoverAlt, type PostCover } from "@fuutu/content";
import { cn } from "@fuutu/utils/cn";
import Image from "next/image";

interface PostCoverImageProps {
	cover: PostCover;
	locale: string;
	sizes: string;
	eager?: boolean;
	className?: string;
}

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
				// The optimizer does not rasterize SVG.
				unoptimized={cover.src.toLowerCase().endsWith(".svg")}
				className="object-cover"
			/>
		</div>
	);
}
