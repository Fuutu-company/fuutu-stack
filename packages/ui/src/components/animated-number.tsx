"use client";

import { useEffect, useRef, useState } from "react";
import { countAt, motionDuration } from "../lib/motion";

interface AnimatedNumberProps {
	value: number;
	/** Formats every frame, e.g. `(n) => format.number(n)`. */
	format?: (value: number) => string;
	/**
	 * Count up from this value on mount. Leave unset for server-rendered
	 * numbers: the first paint then shows the real value (no flash of 0,
	 * no hydration mismatch) and only later changes count.
	 */
	from?: number;
	className?: string;
}

/**
 * A number that counts to its new value (`--duration-count`, ease-out)
 * instead of jumping. Tabular figures keep the width steady while it runs.
 * Screen readers get the final value only; the counting digits are hidden.
 * Reduced motion: the value is set at once.
 */
export function AnimatedNumber({
	value,
	format = String,
	from,
	className,
}: AnimatedNumberProps) {
	const [display, setDisplay] = useState(from ?? value);
	const shownRef = useRef(display);
	const ref = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		const start = shownRef.current;
		if (start === value) return;
		const duration = motionDuration("--duration-count", 700, ref.current);
		if (duration === 0) {
			shownRef.current = value;
			setDisplay(value);
			return;
		}
		let frame = 0;
		const t0 = performance.now();
		const tick = (now: number) => {
			const next = countAt(start, value, (now - t0) / duration);
			shownRef.current = next;
			setDisplay(next);
			if (next !== value) frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		// Interrupted (new value mid-count): continue from where it is.
		return () => cancelAnimationFrame(frame);
	}, [value]);

	return (
		<span ref={ref} className={className} data-slot="animated-number">
			<span aria-hidden="true" className="tabular-nums">
				{format(display)}
			</span>
			<span className="sr-only">{format(value)}</span>
		</span>
	);
}
