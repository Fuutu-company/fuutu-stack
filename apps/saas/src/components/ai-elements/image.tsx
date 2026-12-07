import { cn } from "@fuutu/ui";
import type { ComponentProps } from "react";

/*
 * Adapted from AI Elements `image` (vercel/ai-elements, Apache-2.0).
 * Kit changes: only `data:` image URLs render, so a reply never makes the
 * browser fetch a remote image.
 */

const SAFE_IMAGE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/;

export function isSafeImageUrl(url: string): boolean {
	return SAFE_IMAGE.test(url);
}

export type ImageProps = Omit<ComponentProps<"img">, "src"> & {
	url: string;
	alt: string;
};

export const Image = ({ url, alt, className, ...props }: ImageProps) =>
	isSafeImageUrl(url) ? (
		<img
			alt={alt}
			className={cn("h-auto max-w-full overflow-hidden rounded-2xl", className)}
			src={url}
			{...props}
		/>
	) : null;
