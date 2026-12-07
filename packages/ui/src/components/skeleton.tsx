"use client";

import { useLayoutEffect, useRef } from "react";
import { createSkeletonPresence } from "../lib/skeleton-presence";
import { cn } from "../lib/utils";

const presence =
	typeof window === "undefined"
		? null
		: createSkeletonPresence(
				{
					now: () => performance.now(),
					setTimeout: (fn, ms) => window.setTimeout(fn, ms),
					clearTimeout: (id) => window.clearTimeout(id as number),
				},
				(active) =>
					document.documentElement.toggleAttribute(
						"data-motion-reveal",
						active,
					),
			);

/** Shows after `--skeleton-delay`, so a fast load never flashes it; at once when taking over from another skeleton. */
function Skeleton({
	className,
	...props
}: React.HTMLAttributes<HTMLDivElement>) {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const mounted = presence?.mount();
		if (!mounted) return;
		if (mounted.instant) ref.current?.setAttribute("data-instant", "");
		return mounted.unmount;
	}, []);
	return (
		<div
			ref={ref}
			data-slot="skeleton"
			className={cn(
				"motion-skeleton animate-pulse rounded-md bg-primary/10 motion-reduce:animate-none",
				className,
			)}
			{...props}
		/>
	);
}

export { Skeleton };
