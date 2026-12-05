"use client";

import { authClient } from "@fuutu/auth/client";
import {
	orgSlugOf,
	type ShellOrganization,
	useShellPathname,
	useShellPreview,
} from "./shell-preview";

/**
 * "Where am I?" for the shell: the user's organizations and the one the
 * URL is in (null = personal). The URL decides, not the session's active
 * org — deep links and a stale active-org cookie must not show another
 * org. Inside a shell preview (`/design`) it reads the preview's data.
 */
export function useShellContext(): {
	organizations: ShellOrganization[];
	loading: boolean;
	/** Slug of the org route the shell is on, else null. */
	routeSlug: string | null;
	/** The org of `routeSlug`, once the list has it. */
	active: ShellOrganization | null;
} {
	const preview = useShellPreview();
	const pathname = useShellPathname();
	const { data, isPending } = authClient.useListOrganizations();
	// Better Auth's client returns untyped organizations.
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
