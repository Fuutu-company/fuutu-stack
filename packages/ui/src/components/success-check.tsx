import { cn } from "../lib/utils";

/**
 * A check that draws itself: the circle pops in on the bouncy spring, then
 * the tick strokes in. Use it to confirm a finished action in place (button
 * success, saved row). Decorative — pair it with text or a live region.
 */
function SuccessCheck({ className }: { className?: string }) {
	return (
		<svg
			viewBox="0 0 16 16"
			fill="none"
			aria-hidden="true"
			data-slot="success-check"
			className={cn("motion-pop size-4", className)}
		>
			<path
				d="M3.5 8.5l3 3 6-7"
				pathLength={1}
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				className="motion-check-draw"
			/>
		</svg>
	);
}

export { SuccessCheck };
