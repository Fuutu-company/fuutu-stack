"use client";

import { authClient } from "@fuutu/auth/client";
import {
	orgSlugOf,
	type ShellOrganization,
	useShellPathname,
	useShellPreview,
} from "./shell-preview";

/** The URL decides, not the session's active org: a stale cookie must not show another org. */
export function useShellContext(): {
	organizations: ShellOrganization[];
	loading: boolean;
	routeSlug: string | null;
	active: ShellOrganization | null;
} {
	const preview = useShellPreview();
	const pathname = useShellPathname();
	const { data, isPending } = authClient.useListOrganizations();
	const organizations = (
		preview ? preview.organizations : (data ?? [])
	) as ShellOrganization[];
	const routeSlug = orgSlugOf(pathname);
	return {
		organizations,
		loading: preview ? false : isPending,
		routeSlug,
		active: organizations.find((org) => org.slug === routeSlug) ?? null,
	};
}
