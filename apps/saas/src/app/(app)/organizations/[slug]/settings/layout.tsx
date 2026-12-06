import type { PropsWithChildren } from "react";

/**
 * The membership and the section's role gate are checked by the `[slug]`
 * layout (hard loads: a real 307 or 404 before any skeleton) and by every
 * settings page (soft navigations, which do not run the layouts again —
 * QA N10).
 */
export default function SettingsLayout({ children }: PropsWithChildren) {
	return <div className="mx-auto max-w-4xl space-y-6">{children}</div>;
}
