import { config } from "@fuutu/config";
import { listMembershipsForUser } from "@fuutu/db";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireOnboarded } from "./auth-server";

export const ORG_PICKER_PATH = "/organizations";

/** Query params that travel into the org route (auth notice, bell open request). */
const FORWARDED_PARAMS = ["error", "notifications"] as const;

type ForwardedQuery = Partial<
	Record<(typeof FORWARDED_PARAMS)[number], string | string[]>
>;

/**
 * Last-used org while still a member, else the only org; null when
 * ambiguous. The active org only picks a target, never a page's data scope.
 */
export function pickOrgSlugForRedirect(
	memberships: readonly { id: string; slug: string }[],
	lastUsedOrgId: string | null | undefined,
): string | null {
	const lastUsed = lastUsedOrgId
		? memberships.find((org) => org.id === lastUsedOrgId)
		: undefined;
	if (lastUsed) return lastUsed.slug;
	const [only, ...others] = memberships;
	return only && others.length === 0 ? only.slug : null;
}

/** Layouts get no `searchParams`; reads `x-search`, set by the proxy. */
export async function forwardedQuery(): Promise<ForwardedQuery> {
	const query = new URLSearchParams((await headers()).get("x-search") ?? "");
	const notice: ForwardedQuery = {};
	for (const name of FORWARDED_PARAMS) {
		const value = query.get(name);
		if (value) notice[name] = value;
	}
	return notice;
}

/**
 * Redirects an org-only feature's personal URL into an org (or the picker);
 * 404 with orgs off. Call from the route's own `layout.tsx`, above its
 * `loading.tsx` (a real 307, not a meta refresh after a streamed skeleton),
 * never from a shared layout.
 */
export async function redirectToOrgRoute(
	segment: string,
	notice?: ForwardedQuery,
): Promise<never> {
	if (config.features.organizationsMode === "off") notFound();
	const session = await requireOnboarded();
	const memberships = await listMembershipsForUser(session.user.id);
	const slug = pickOrgSlugForRedirect(
		memberships,
		(session.session as { activeOrganizationId?: string | null })
			.activeOrganizationId,
	);
	const target = slug ? `/organizations/${slug}/${segment}` : ORG_PICKER_PATH;
	const query = new URLSearchParams();
	for (const name of FORWARDED_PARAMS) {
		const value = [notice?.[name]].flat()[0];
		if (value) query.set(name, value);
	}
	redirect(query.size > 0 ? `${target}?${query.toString()}` : target);
}
