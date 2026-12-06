"use client";

import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
	cn,
} from "@fuutu/ui";
import type { LucideIcon } from "lucide-react";
import { ChevronDownIcon, DotIcon, ListTreeIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

/*
 * Adapted from AI Elements `chain-of-thought` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui, one Collapsible (no
 * @radix-ui/react-use-controllable-state), translated header from the
 * caller, reduced motion.
 */

export type ChainOfThoughtProps = ComponentProps<typeof Collapsible>;

export const ChainOfThought = ({
	className,
	...props
}: ChainOfThoughtProps) => (
	<Collapsible className={cn("not-prose w-full", className)} {...props} />
);

export type ChainOfThoughtHeaderProps = ComponentProps<
	typeof CollapsibleTrigger
>;

export const ChainOfThoughtHeader = ({
	className,
	children,
	...props
}: ChainOfThoughtHeaderProps) => (
	<CollapsibleTrigger
		className={cn(
			"group flex w-full items-center gap-2 rounded-md text-muted-foreground text-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
			className,
		)}
		{...props}
	>
		<ListTreeIcon className="size-4" />
		<span className="flex-1 text-left">{children}</span>
		<ChevronDownIcon className="size-4 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
	</CollapsibleTrigger>
);

export type ChainOfThoughtContentProps = ComponentProps<
	typeof CollapsibleContent
>;

export const ChainOfThoughtContent = ({
	className,
	...props
}: ChainOfThoughtContentProps) => (
	<CollapsibleContent
		className={cn(
			"data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 mt-3 space-y-3 outline-none data-[state=closed]:animate-out data-[state=open]:animate-in motion-reduce:animate-none",
			className,
		)}
		{...props}
	/>
);

export type ChainOfThoughtStepProps = ComponentProps<"div"> & {
	icon?: LucideIcon;
	label: ReactNode;
	description?: ReactNode;
	status?: "complete" | "active" | "pending";
	/** The last step draws no connector line. */
	last?: boolean;
};

const stepStatusStyles = {
	active: "text-foreground",
	complete: "text-muted-foreground",
	pending: "text-muted-foreground/50",
};

export const ChainOfThoughtStep = ({
	className,
	icon: Icon = DotIcon,
	label,
	description,
	status = "complete",
	last,
	children,
	...props
}: ChainOfThoughtStepProps) => (
	<div
		className={cn("flex gap-2 text-sm", stepStatusStyles[status], className)}
		data-status={status}
		{...props}
	>
		<div className="relative mt-0.5">
			<Icon className="size-4" />
			{last ? null : (
				<div className="absolute top-6 -bottom-3 left-1/2 -mx-px w-px bg-border" />
			)}
		</div>
		<div className="min-w-0 flex-1 space-y-1.5 overflow-hidden">
			<div>{label}</div>
			{description ? (
				<div className="text-muted-foreground text-xs">{description}</div>
			) : null}
			{children}
		</div>
	</div>
);

export type ChainOfThoughtSearchResultsProps = ComponentProps<"div">;

export const ChainOfThoughtSearchResults = ({
	className,
	...props
}: ChainOfThoughtSearchResultsProps) => (
	<div
		className={cn("flex flex-wrap items-center gap-1.5", className)}
		{...props}
	/>
);

export type ChainOfThoughtSearchResultProps = ComponentProps<"span">;

export const ChainOfThoughtSearchResult = ({
	className,
	...props
}: ChainOfThoughtSearchResultProps) => (
	<span
		className={cn(
			"inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-secondary-foreground text-xs",
			className,
		)}
		{...props}
	/>
);
