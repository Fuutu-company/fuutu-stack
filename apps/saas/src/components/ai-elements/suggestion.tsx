"use client";

import { Button, cn } from "@fuutu/ui";
import type { ComponentProps } from "react";
import { useCallback } from "react";

/*
 * Adapted from AI Elements `suggestion` (vercel/ai-elements, Apache-2.0).
 * Kit change: wraps instead of the horizontal ScrollArea dependency.
 */

export type SuggestionsProps = ComponentProps<"div">;

export const Suggestions = ({
	className,
	children,
	...props
}: SuggestionsProps) => (
	<div
		className={cn(
			"flex flex-wrap items-center justify-center gap-2",
			className,
		)}
		{...props}
	>
		{children}
	</div>
);

export type SuggestionProps = Omit<ComponentProps<typeof Button>, "onClick"> & {
	suggestion: string;
	onClick?: (suggestion: string) => void;
};

export const Suggestion = ({
	suggestion,
	onClick,
	className,
	variant = "outline",
	size = "sm",
	children,
	...props
}: SuggestionProps) => {
	const handleClick = useCallback(() => {
		onClick?.(suggestion);
	}, [onClick, suggestion]);

	return (
		<Button
			className={cn(
				"h-auto min-h-8 cursor-pointer whitespace-normal rounded-full px-4 py-1.5 text-left",
				className,
			)}
			onClick={handleClick}
			size={size}
			type="button"
			variant={variant}
			{...props}
		>
			{children || suggestion}
		</Button>
	);
};
