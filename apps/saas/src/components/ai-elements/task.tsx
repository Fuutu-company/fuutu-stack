"use client";

import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
	cn,
} from "@fuutu/ui";
import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

/*
 * Adapted from AI Elements `task` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui, an icon slot on the trigger,
 * reduced motion.
 */

export type TaskItemFileProps = ComponentProps<"span">;

export const TaskItemFile = ({ className, ...props }: TaskItemFileProps) => (
	<span
		className={cn(
			"inline-flex items-center gap-1 rounded-md border bg-secondary px-1.5 py-0.5 text-foreground text-xs",
			className,
		)}
		{...props}
	/>
);

export type TaskItemProps = ComponentProps<"div">;

export const TaskItem = ({ className, ...props }: TaskItemProps) => (
	<div className={cn("text-muted-foreground text-sm", className)} {...props} />
);

export type TaskProps = ComponentProps<typeof Collapsible>;

export const Task = ({ defaultOpen = true, ...props }: TaskProps) => (
	<Collapsible defaultOpen={defaultOpen} {...props} />
);

export type TaskTriggerProps = Omit<
	ComponentProps<typeof CollapsibleTrigger>,
	"title"
> & {
	title: ReactNode;
	icon?: ReactNode;
};

export const TaskTrigger = ({
	className,
	title,
	icon,
	...props
}: TaskTriggerProps) => (
	<CollapsibleTrigger
		className={cn(
			"group flex w-full items-center gap-2 rounded-md text-left text-muted-foreground text-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
			className,
		)}
		{...props}
	>
		{icon}
		<span className="min-w-0 flex-1">{title}</span>
		<ChevronDownIcon className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
	</CollapsibleTrigger>
);

export type TaskContentProps = ComponentProps<typeof CollapsibleContent>;

export const TaskContent = ({
	children,
	className,
	...props
}: TaskContentProps) => (
	<CollapsibleContent
		className={cn(
			"data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 outline-none data-[state=closed]:animate-out data-[state=open]:animate-in motion-reduce:animate-none",
			className,
		)}
		{...props}
	>
		<div className="mt-2 ml-2 space-y-2 border-muted border-l-2 pl-4">
			{children}
		</div>
	</CollapsibleContent>
);
