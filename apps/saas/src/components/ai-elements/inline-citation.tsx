"use client";

import {
	cn,
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@fuutu/ui";
import type { ComponentProps } from "react";
import { hostOf } from "./sources";

/*
 * Adapted from AI Elements `inline-citation` (vercel/ai-elements, Apache-2.0).
 * Kit changes: a tooltip instead of hover-card + carousel (no extra
 * dependencies), one source per citation, the badge is the link itself.
 */

export type InlineCitationSource = { url: string; title?: string };

export type InlineCitationProps = ComponentProps<"a"> & {
	index: number;
	source: InlineCitationSource;
};

/** A numbered citation badge: hover or focus shows the source, click opens it. */
export const InlineCitation = ({
	index,
	source,
	className,
	...props
}: InlineCitationProps) => (
	<TooltipProvider>
		<Tooltip>
			<TooltipTrigger asChild>
				<a
					aria-label={`${index}: ${source.title ?? hostOf(source.url)}`}
					className={cn(
						"mx-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-muted px-1.5 align-[0.15em] font-medium text-[10px] text-muted-foreground tabular-nums no-underline transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
						className,
					)}
					data-citation={index}
					href={source.url}
					rel="noopener noreferrer"
					target="_blank"
					{...props}
				>
					{hostOf(source.url).split(".").slice(-2, -1)[0] ?? index}
				</a>
			</TooltipTrigger>
			<TooltipContent className="max-w-72" side="top">
				<p className="font-medium">{source.title ?? source.url}</p>
				<p className="opacity-80">{hostOf(source.url)}</p>
			</TooltipContent>
		</Tooltip>
	</TooltipProvider>
);

/**
 * Turns the `[1]`, `[2]` … citations of a reply into markdown links the
 * renderer shows as inline citations (`#cite-1`). Only numbers that have a
 * source are linked; fenced and inline code stay untouched.
 */
export function linkCitations(markdown: string, sourceCount: number): string {
	if (sourceCount === 0) return markdown;
	return markdown
		.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
		.map((chunk, index) =>
			index % 2 === 1
				? chunk
				: chunk.replace(/\[(\d{1,2})\](?![(:[])/g, (match, n: string) => {
						const number = Number(n);
						return number >= 1 && number <= sourceCount
							? `[${number}](#cite-${number})`
							: match;
					}),
		)
		.join("");
}

/** The source number of a citation link (`#cite-2` → 2), else null. */
export function citationNumber(href: string | undefined): number | null {
	const match = href?.match(/^#cite-(\d{1,2})$/);
	return match ? Number(match[1]) : null;
}
