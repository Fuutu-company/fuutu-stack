"use client";

import type { UserWithRole } from "@fuutu/auth/types";
import type { PlanId } from "@fuutu/payments/config";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, type ReactNode, useContext } from "react";

export type ShellOrganization = {
	id: string;
	name: string;
	slug: string;
	logo?: string | null;
};

/** Demo data for the `/design` shell preview, read instead of the live session and route. */
export interface ShellPreviewData {
	pathname: string;
	tab?: string | null;
	user: UserWithRole;
	organizations: ShellOrganization[];
	/** Missing means the free plan. */
	orgPlans?: Record<string, PlanId>;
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

export function useShellPreview(): ShellPreviewData | null {
	return useContext(ShellPreviewContext);
}

export function useShellPathname(): string {
	const preview = useShellPreview();
	const pathname = usePathname();
	return preview ? preview.pathname : pathname;
}

export function useShellTab(): string | null {
	const preview = useShellPreview();
	const tab = useSearchParams().get("tab");
	return preview ? (preview.tab ?? null) : tab;
}

const ORG_ROUTE = /^\/organizations\/([^/]+)/;

export function orgSlugOf(pathname: string): string | null {
	return pathname.match(ORG_ROUTE)?.[1] ?? null;
}
