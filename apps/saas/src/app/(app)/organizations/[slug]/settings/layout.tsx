import type { PropsWithChildren } from "react";

/** Membership and the section's role gate are checked by the `[slug]` layout (hard loads) and every page (soft navigations). */
export default function SettingsLayout({ children }: PropsWithChildren) {
	return <div className="mx-auto max-w-4xl space-y-6">{children}</div>;
}
