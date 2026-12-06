"use client";

import {
	Button,
	cn,
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@fuutu/ui";
import { XIcon } from "lucide-react";
import type { ComponentProps, HTMLAttributes } from "react";

/*
 * Adapted from AI Elements `artifact` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui, translated labels from the caller
 * (close and action labels are required), Tactile radius.
 */

export type ArtifactProps = HTMLAttributes<HTMLDivElement>;

export const Artifact = ({ className, ...props }: ArtifactProps) => (
	<div
		className={cn(
			"flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm",
			className,
		)}
		{...props}
	/>
);

export type ArtifactHeaderProps = HTMLAttributes<HTMLDivElement>;

export const ArtifactHeader = ({
	className,
	...props
}: ArtifactHeaderProps) => (
	<div
		className={cn(
			"flex items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5",
			className,
		)}
		{...props}
	/>
);

export type ArtifactCloseProps = ComponentProps<typeof Button> & {
	label: string;
};

export const ArtifactClose = ({
	className,
	label,
	...props
}: ArtifactCloseProps) => (
	<Button
		aria-label={label}
		className={cn("text-muted-foreground hover:text-foreground", className)}
		size="icon-sm"
		type="button"
		variant="ghost"
		{...props}
	>
		<XIcon className="size-4" />
	</Button>
);

export type ArtifactTitleProps = HTMLAttributes<HTMLParagraphElement>;

export const ArtifactTitle = ({ className, ...props }: ArtifactTitleProps) => (
	<p
		className={cn("truncate font-medium text-foreground text-sm", className)}
		{...props}
	/>
);

export type ArtifactDescriptionProps = HTMLAttributes<HTMLParagraphElement>;

export const ArtifactDescription = ({
	className,
	...props
}: ArtifactDescriptionProps) => (
	<p
		className={cn("truncate text-muted-foreground text-xs", className)}
		{...props}
	/>
);

export type ArtifactActionsProps = HTMLAttributes<HTMLDivElement>;

export const ArtifactActions = ({
	className,
	...props
}: ArtifactActionsProps) => (
	<div className={cn("flex items-center gap-1", className)} {...props} />
);

export type ArtifactActionProps = ComponentProps<typeof Button> & {
	label: string;
};

export const ArtifactAction = ({
	label,
	children,
	className,
	...props
}: ArtifactActionProps) => (
	<TooltipProvider>
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					aria-label={label}
					className={cn(
						"text-muted-foreground hover:text-foreground",
						className,
					)}
					size="icon-sm"
					type="button"
					variant="ghost"
					{...props}
				>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	</TooltipProvider>
);

export type ArtifactContentProps = HTMLAttributes<HTMLDivElement>;

export const ArtifactContent = ({
	className,
	...props
}: ArtifactContentProps) => (
	<div className={cn("min-h-0 flex-1 overflow-auto", className)} {...props} />
);
