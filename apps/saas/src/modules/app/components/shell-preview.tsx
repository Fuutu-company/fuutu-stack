"use client";

import type { UserWithRole } from "@fuutu/auth/types";
import type { PlanId } from "@fuutu/payments/config";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, type ReactNode, useContext } from "react";

/** Organization as the shell shows it (switcher, breadcrumbs). */
export type ShellOrganization = {
	id: string;
	name: string;
	slug: string;
	logo?: string | null;
};

/**
 * Demo data for a contained preview of the app shell (the `/design` page).
 * Inside `ShellPreviewProvider` the sidebar, header, switcher and user menu
 * read these values instead of the live session, organizations and route.
 */
export interface ShellPreviewData {
	/** The route the preview pretends to be on (drives active items). */
	pathname: string;
	/** `?tab=` of that route, if any. */
	tab?: string | null;
	user: UserWithRole;
	organizations: ShellOrganization[];
	/** Plan per organization id; missing means the free plan. */
	orgPlans?: Record<string, PlanId>;
	/** The user's member role in the org of `pathname`. */
	orgRole?: string;
	unreadNotifications?: number;
}

const ShellPreviewContext = createContext<ShellPreviewData | null>(null);

export function ShellPreviewProvider({
	value,
	children,
}: {
	value: ShellPreviewData;
	children: ReactNode;
}) {
	return (
		<ShellPreviewContext.Provider value={value}>
			{children}
		</ShellPreviewContext.Provider>
	);
}

/** Demo data when rendered inside a shell preview, otherwise null. */
export function useShellPreview(): ShellPreviewData | null {
	return useContext(ShellPreviewContext);
}

/** The current route — the preview's route inside a shell preview. */
export function useShellPathname(): string {
	const preview = useShellPreview();
	const pathname = usePathname();
	return preview ? preview.pathname : pathname;
}

/** `?tab=` of the current route — the preview's tab inside a shell preview. */
export function useShellTab(): string | null {
	const preview = useShellPreview();
	const tab = useSearchParams().get("tab");
	return preview ? (preview.tab ?? null) : tab;
}

const ORG_ROUTE = /^\/organizations\/([^/]+)/;

/** Slug of the org route the shell is on, or null outside org routes. */
export function orgSlugOf(pathname: string): string | null {
	return pathname.match(ORG_ROUTE)?.[1] ?? null;
}
