"use client";

import { Maximize2, Minimize2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "../../lib/utils";

type ExpandableWrapperProps = {
	children: React.ReactNode;
	ariaLabel?: string;
	/** Interactive content can't sit inside a <button>: use a corner control. */
	interactive?: boolean;
};

export function ExpandableWrapper({
	children,
	ariaLabel,
	interactive = false,
}: ExpandableWrapperProps) {
	const [expanded, setExpanded] = useState(false);
	const toggle = useCallback(() => setExpanded((v) => !v), []);
	const close = useCallback(() => setExpanded(false), []);

	useEffect(() => {
		if (!expanded) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") close();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [expanded, close]);

	// left:50% + translate keeps overflow symmetric (auto margins clamp to 0).
	// z-index drops only after the collapse transition, so the frame doesn't pop under siblings.
	const frameStyle: React.CSSProperties = {
		position: "relative",
		left: "50%",
		translate: "-50% 0",
		zIndex: expanded ? 50 : 10,
		width: expanded ? "min(92vw, 160%)" : "100%",
		transition: `width 0.4s cubic-bezier(0.34,1.56,0.64,1), z-index 0s ${expanded ? "0s" : "0.4s"}`,
	};

	return (
		<div className="relative">
			{/* Dark scrim is theme-independent by design. */}
			<div
				aria-hidden="true"
				onClick={close}
				style={{
					position: "fixed",
					inset: 0,
					zIndex: 40,
					background: "oklch(0% 0 0 / 55%)",
					backdropFilter: "blur(4px)",
					pointerEvents: expanded ? "auto" : "none",
					opacity: expanded ? 1 : 0,
					transition: "opacity 0.25s ease",
				}}
			/>
			{interactive ? (
				<div style={frameStyle}>
					{children}
					{/* Interactive content can't be wrapped in a button. */}
					<button
						type="button"
						aria-label={ariaLabel}
						aria-expanded={expanded}
						onClick={toggle}
						className="absolute top-2 right-2 z-10 flex size-9 items-center justify-center rounded-full bg-background/60 text-foreground backdrop-blur-sm transition-colors hover:bg-background/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
					>
						{expanded ? (
							<Minimize2 className="size-4" aria-hidden="true" />
						) : (
							<Maximize2 className="size-4" aria-hidden="true" />
						)}
					</button>
				</div>
			) : (
				/* Width, not scale: internals re-scale through cqi units. */
				<button
					type="button"
					aria-label={ariaLabel}
					aria-expanded={expanded}
					onClick={toggle}
					className={cn(
						"block w-full focus-visible:outline-none",
						expanded ? "cursor-zoom-out" : "cursor-zoom-in",
					)}
					style={frameStyle}
				>
					{children}
				</button>
			)}
		</div>
	);
}
