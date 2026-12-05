import { cn } from "@fuutu/ui";
import type { ComponentProps } from "react";

/*
 * Adapted from AI Elements `image` (vercel/ai-elements, Apache-2.0).
 * Kit changes: takes a file part's data URL. Only `data:` URLs of image
 * types render — a reply never makes the browser fetch a remote image
 * (see markdown.tsx), so a generated image is inlined by the server.
 */

const SAFE_IMAGE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/;

/** True for an inline image the chat may render. */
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
