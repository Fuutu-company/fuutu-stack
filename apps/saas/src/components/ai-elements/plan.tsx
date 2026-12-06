"use client";

import {
	Card,
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
	cn,
} from "@fuutu/ui";
import { ChevronsUpDownIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Shimmer } from "./shimmer";

/*
 * Adapted from AI Elements `plan` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui (Card without its sub-slots — the
 * header is a plain row), translated trigger label from the caller.
 */

export type PlanProps = ComponentProps<typeof Collapsible>;

export const Plan = ({ className, children, ...props }: PlanProps) => (
	<Collapsible asChild data-slot="plan" {...props}>
		<Card className={cn("w-full gap-0 py-0 shadow-none", className)}>
			{children}
		</Card>
	</Collapsible>
);

export type PlanHeaderProps = ComponentProps<"div"> & {
	title: string;
	description?: ReactNode;
	isStreaming?: boolean;
	/** Accessible name of the expand / collapse button. */
	toggleLabel: string;
};

export const PlanHeader = ({
	className,
	title,
	description,
	isStreaming,
	toggleLabel,
	...props
}: PlanHeaderProps) => (
	<div
		className={cn("flex items-start justify-between gap-3 p-4", className)}
		data-slot="plan-header"
		{...props}
	>
		<div className="min-w-0 space-y-1">
			<div className="font-semibold text-sm">
				{isStreaming ? <Shimmer as="span">{title}</Shimmer> : title}
			</div>
			{description ? (
				<p className="text-muted-foreground text-sm">{description}</p>
			) : null}
		</div>
		<CollapsibleTrigger
			aria-label={toggleLabel}
			className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
		>
			<ChevronsUpDownIcon className="size-4" />
		</CollapsibleTrigger>
	</div>
);

export type PlanContentProps = ComponentProps<typeof CollapsibleContent>;

export const PlanContent = ({ className, ...props }: PlanContentProps) => (
	<CollapsibleContent
		className={cn("px-4 pb-4", className)}
		data-slot="plan-content"
		{...props}
	/>
);

export type PlanFooterProps = ComponentProps<"div">;

export const PlanFooter = ({ className, ...props }: PlanFooterProps) => (
	<div
		className={cn("flex items-center gap-2 border-t px-4 py-3", className)}
		data-slot="plan-footer"
		{...props}
	/>
);
