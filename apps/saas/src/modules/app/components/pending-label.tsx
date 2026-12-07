"use client";

import { useLinkStatus } from "next/link";
import type { ReactNode } from "react";

/** Pulses only after 120ms, so fast navigations stay calm. Must sit inside the `<Link>`. */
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
