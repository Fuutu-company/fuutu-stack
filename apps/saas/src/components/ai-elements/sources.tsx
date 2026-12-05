"use client";

import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
	cn,
} from "@fuutu/ui";
import { ChevronDownIcon, GlobeIcon } from "lucide-react";
import type { ComponentProps } from "react";

/*
 * Adapted from AI Elements `sources` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui, the trigger label comes from the
 * caller (translated), the source shows its host, semantic tokens only.
 */

export type SourcesProps = ComponentProps<typeof Collapsible>;

export const Sources = ({ className, ...props }: SourcesProps) => (
	<Collapsible className={cn("not-prose text-xs", className)} {...props} />
);

export type SourcesTriggerProps = ComponentProps<typeof CollapsibleTrigger>;

export const SourcesTrigger = ({
	className,
	children,
	...props
}: SourcesTriggerProps) => (
	<CollapsibleTrigger
		className={cn(
			"group flex items-center gap-1.5 rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
			className,
		)}
		{...props}
	>
		<GlobeIcon className="size-3.5" />
		<span className="font-medium">{children}</span>
		<ChevronDownIcon className="size-3.5 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
	</CollapsibleTrigger>
);

export type SourcesContentProps = ComponentProps<typeof CollapsibleContent>;

export const SourcesContent = ({
	className,
	...props
}: SourcesContentProps) => (
	<CollapsibleContent
		className={cn(
			"data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 mt-2 flex flex-col gap-1.5 outline-none data-[state=closed]:animate-out data-[state=open]:animate-in motion-reduce:animate-none",
			className,
		)}
		{...props}
	/>
);

/** The host of a URL ("developer.mozilla.org"), or the URL itself. */
export function hostOf(url: string): string {
	try {
		return new URL(url).host.replace(/^www\./, "");
	} catch {
		return url;
	}
}

export type SourceProps = ComponentProps<"a"> & {
	/** 1-based number the reply cites it with. */
	index?: number;
};

export const Source = ({
	href,
	title,
	index,
	className,
	children,
	...props
}: SourceProps) => (
	<a
		className={cn(
			"flex max-w-full items-center gap-2 rounded-xl border bg-card px-3 py-2 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
			className,
		)}
		href={href}
		rel="noopener noreferrer"
		target="_blank"
		{...props}
	>
		{children ?? (
			<>
				{index ? (
					<span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-[10px] text-muted-foreground tabular-nums">
						{index}
					</span>
				) : null}
				<span className="min-w-0">
					<span className="block truncate font-medium text-foreground">
						{title}
					</span>
					<span className="block truncate text-muted-foreground">
						{href ? hostOf(href) : null}
					</span>
				</span>
			</>
		)}
	</a>
);
