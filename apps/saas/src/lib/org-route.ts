import { config } from "@fuutu/config";
import { listMembershipsForUser } from "@fuutu/db";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireOnboarded } from "./auth-server";

/** Where a personal URL of an org-only feature sends a user without an org. */
export const ORG_PICKER_PATH = "/organizations";

/**
 * Query params of the personal URL that travel into the org route: the
 * auth notice (`?error=forbidden`, `ErrorToast`) and the bell's open
 * request (`?notifications=open`, `NotificationBell` — old `/notifications`
 * links).
 */
const FORWARDED_PARAMS = ["error", "notifications"] as const;

type ForwardedQuery = Partial<
	Record<(typeof FORWARDED_PARAMS)[number], string | string[]>
>;

/**
 * The org a personal URL of an org-only feature (e.g. `/crm`) opens: the
 * last-used org while the user is still a member of it, else their only
 * org; `null` (→ org picker) when that is ambiguous or they have none.
 * `lastUsedOrgId` is the session's active org — used only to pick a
 * redirect target, never as the data scope of a page.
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

/**
 * The `FORWARDED_PARAMS` of the request's query, for a route layout that
 * redirects on (layouts get no `searchParams`): `x-search`, which the
 * proxy sets from the request URL.
 */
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
 * Org-only features have no personal route: their personal URL redirects
 * to `/organizations/<slug>/<segment>` of the org `pickOrgSlugForRedirect`
 * chooses, or to the org picker. The org page then scopes everything by
 * the slug in its URL (`requireOrgMembership`). 404 with orgs switched off.
 * The `FORWARDED_PARAMS` of `notice` (`forwardedQuery()`) travel along.
 * Call it from the route's own `layout.tsx`, above its `loading.tsx` (a
 * real 307, not a meta refresh after a streamed skeleton) — never from a
 * layout shared with other routes, nor below a `loading.tsx`
 * (QA B01 / B4-3; `org-redirect-status-guard.test.ts`).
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
