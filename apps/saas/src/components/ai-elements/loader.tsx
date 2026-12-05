import { cn } from "@fuutu/ui";
import type { HTMLAttributes } from "react";

/*
 * Adapted from AI Elements `loader` (vercel/ai-elements, Apache-2.0).
 * Kit changes: three pulsing dots (CSS only) instead of the spinner SVG,
 * still under reduced motion.
 */

export type LoaderProps = HTMLAttributes<HTMLDivElement> & {
	/** Accessible status text. */
	label: string;
};

export const Loader = ({ className, label, ...props }: LoaderProps) => (
	<div
		className={cn("inline-flex items-center gap-1", className)}
		role="status"
		{...props}
	>
		<span className="sr-only">{label}</span>
		{[0, 150, 300].map((delay) => (
			<span
				aria-hidden
				className="size-1.5 animate-pulse rounded-full bg-muted-foreground motion-reduce:animate-none"
				key={delay}
				style={{ animationDelay: `${delay}ms` }}
			/>
		))}
	</div>
);
