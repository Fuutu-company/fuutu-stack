"use client";

import { cn } from "@fuutu/ui";
import type { ElementType } from "react";
import { memo } from "react";

/*
 * Adapted from AI Elements `shimmer` (vercel/ai-elements, Apache-2.0).
 * Kit change: a CSS pulse instead of the `motion` dependency, off under
 * `prefers-reduced-motion`.
 */

export interface TextShimmerProps {
	children: string;
	as?: ElementType;
	className?: string;
}

const ShimmerComponent = ({
	children,
	as: Component = "p",
	className,
}: TextShimmerProps) => (
	<Component
		className={cn(
			"inline-block animate-pulse text-muted-foreground motion-reduce:animate-none",
			className,
		)}
	>
		{children}
	</Component>
);

export const Shimmer = memo(ShimmerComponent);
