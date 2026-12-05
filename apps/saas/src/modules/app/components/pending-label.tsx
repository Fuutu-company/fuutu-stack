"use client";

import { useLinkStatus } from "next/link";
import type { ReactNode } from "react";

/**
 * A nav link's label that answers while the next route loads: it pulses
 * softly — but only after 120ms, so fast navigations stay calm and only a
 * slow one says "working on it". It replaces the label span (nav items hold
 * the label only, no marker dots), and must sit inside the `<Link>`
 * (useLinkStatus reads the nearest one). Reduced motion: no pulse.
 */
export function PendingLabel({ children }: { children: ReactNode }) {
	const { pending } = useLinkStatus();
	return (
		<span
			data-pending={pending || undefined}
			className="data-pending:animate-pulse motion-reduce:data-pending:animate-none data-pending:[animation-delay:120ms]"
		>
			{children}
		</span>
	);
}
