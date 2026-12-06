import { auth } from "@fuutu/auth";
import { authConfig } from "@fuutu/auth/config";
import { isImpersonationExpired } from "@fuutu/auth/impersonation";
import { endImpersonationIfAccessLost } from "@fuutu/auth/impersonation-access";
import { endExpiredImpersonation } from "@fuutu/auth/impersonation-expiry";
import { getSignedInRedirect } from "@fuutu/auth/redirect";
import {
	isBanActive,
	type UserWithRole,
	userHasPermission,
} from "@fuutu/auth/types";
import { config } from "@fuutu/config";
import {
	countOrganizationsForUser,
	getOrganizationBySlug,
	getOrganizationMemberRole,
	getUserAccessState,
	hasAcceptedInvitation,
	isOrganizationMember,
	isUserSessionLive,
} from "@fuutu/db";
import {
	hasSystemPermission,
	orgCan,
	PERMISSIONS,
	SYSTEM_POLICY,
	SystemAccessControl,
	toSystemRole,
} from "@fuutu/rbac";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import {
	firstVisibleOrgSettingsSection,
	isOrgSettingsSectionPermitted,
	type OrgSettingsSectionKey,
	orgHomeHref,
	orgSettingsGateForPath,
	orgSettingsSection,
	orgSettingsSectionHref,
} from "../modules/app/organizations/settings-sections";

const ac = new SystemAccessControl(SYSTEM_POLICY);

const readSession = cache(async () => {
	return await auth.api.getSession({
		headers: await headers(),
	});
});

/**
 * The current session (cached per request). An impersonation past
 * `authConfig.admin.impersonationMinutes` ends (row deleted, expiry
 * audited once), so does one whose admin lost the permission
 * (`impersonate_ended_lost_access`) or whose row is already gone —
 * `endedImpersonation` then tells `requireAuth` to sign out.
 */
const resolveSession = cache(async () => {
	const session = await readSession();
	if (session && isImpersonationExpired(session.session)) {
		await endExpiredImpersonation(session.session);
		return { session: null, endedImpersonation: true };
	}
	if (session && (await endImpersonationIfAccessLost(session.session))) {
		return { session: null, endedImpersonation: true };
	}
	return { session, endedImpersonation: false };
});

/**
 * Get the current session (cached per request). An ended impersonation
 * (expired, admin lost access, row gone) counts as signed out.
 */
export const getSession = cache(async () => (await resolveSession()).session);

/**
 * Require authentication - redirect to sign-in if not authenticated
 * Use this in server components/layouts that need authentication.
 * An ended impersonation is signed out first.
 */
export async function requireAuth() {
	const { session, endedImpersonation } = await resolveSession();
	if (endedImpersonation) {
		try {
			await auth.api.signOut({ headers: await headers() });
		} catch {
			// Already gone — the request is signed out either way.
		}
		redirect(authConfig.redirects.afterSignOut);
	}

	if (!session) {
		redirect("/auth/sign-in");
	}

	const user = session.user as UserWithRole;
	if (isBanActive(user)) {
		redirect("/auth/suspended");
	}

	return session;
}

/**
 * Sign-in / sign-up only: a visitor with a valid session goes straight to the
 * post-login destination (`getSignedInRedirect`). A signed OAuth
 * authorization request (`sig`) keeps the page.
 */
export async function redirectIfSignedIn(
	params: Record<string, string | string[] | undefined>,
) {
	const target = getSignedInRedirect(params);
	if (target === null) return;
	const session = await getSession();
	if (!session) return;
	redirect(target);
}

/**
 * Whether the signed-in user may see the admin area — a render hint for
 * the sidebar's first paint (no layout shift while the client session
 * loads). Never an access check: the admin layout runs `requireAdmin()`.
 */
export async function viewerSeesAdmin(): Promise<boolean> {
	const session = await getSession();
	return session
		? userHasPermission(
				ac,
				session.user as UserWithRole,
				PERMISSIONS.VIEW_ADMIN,
			)
		: false;
}

/**
 * Require admin role - redirect if not authenticated or not admin
 * Better Auth stores role on user record (set via admin plugin).
 * Role, ban and the session row are re-read from the database — a
 * demotion, ban or revoked session must not survive the cookie cache.
 */
export async function requireAdmin() {
	const session = await requireAuth();

	if (
		!userHasPermission(ac, session.user as UserWithRole, PERMISSIONS.VIEW_ADMIN)
	) {
		redirect("/dashboard?error=forbidden");
	}
	// Support acting as a user never reaches the admin area.
	if ((session.session as { impersonatedBy?: string | null }).impersonatedBy) {
		redirect("/dashboard?error=forbidden");
	}
	const [state, live] = await Promise.all([
		getUserAccessState(session.user.id),
		isUserSessionLive({
			userId: session.user.id,
			sessionId: session.session.id,
		}),
	]);
	if (
		!state ||
		!live ||
		isBanActive(state) ||
		!hasSystemPermission(ac, toSystemRole(state.role), PERMISSIONS.VIEW_ADMIN)
	) {
		redirect("/dashboard?error=forbidden");
	}

	return session;
}

/**
 * Require authentication AND a completed onboarding flow. Use this in the
 * authenticated `(app)` layout to force new users through `/onboarding`
 * before they can access dashboard / settings / etc.
 *
 * The answer depends on the user only, never on the pathname: layouts
 * are not re-rendered on soft navigation, so a redirect streamed once
 * stays in the client's cached segment. `/onboarding` therefore lives in
 * its own route group (`(onboarding)`, `requireAuth()` only), outside the
 * layout that sends users there (QA B01).
 */
export async function requireOnboarded() {
	const session = await requireAuth();
	let user = session.user as UserWithRole & { onboardingComplete?: boolean };
	if (user.onboardingComplete === false) {
		// The session payload may come from Better Auth's cookie cache (5min TTL)
		// and still carry onboardingComplete=false after the wizard flipped the
		// DB flag. Re-check against a fresh session before redirecting — this
		// avoids trapping users in /onboarding until the cache expires.
		const fresh = await auth.api.getSession({
			headers: await headers(),
			query: { disableCookieCache: true },
		});
		user = (fresh?.user ?? user) as typeof user;
		if (user.onboardingComplete === false) {
			redirect("/onboarding");
		}
	}
	return session;
}

/**
 * The `/onboarding` layout's gate: signed in, onboarding not finished. A
 * user who finished it goes to the post-sign-in page instead of starting
 * the wizard over (QA B13). The cookie cache can only lag behind towards
 * "not finished" (the wizard refreshes it on completion), which at worst
 * shows the wizard once more.
 */
export async function requireUnfinishedOnboarding() {
	const session = await requireAuth();
	const user = session.user as { onboardingComplete?: boolean };
	if (user.onboardingComplete === true) {
		redirect(authConfig.redirects.afterSignIn);
	}
	return session;
}

/**
 * Require authentication AND — when `features.organizationsMode === "forced"`
 * — membership in at least one organization. A user with zero memberships is
 * redirected to `/organizations` (the forced-mode landing where they can
 * create an org or accept a pending invitation).
 *
 * The answer depends on the user only, never on the pathname: layouts are
 * not re-rendered on soft navigation (QA B01). It runs in the
 * `(app)/(org-required)` layout; `/organizations`, the account settings
 * (account deletion needs no organization), the system admin area (its
 * own `requireAdmin` layout — an operator belongs to no customer org, QA
 * N6) and `/onboarding` live outside it (QA B4-3).
 *
 * No-op in "off" and "on" modes. The proxy pre-check is only an optimistic
 * hint — this DB-backed check is the real gate.
 */
export async function requireOrg() {
	const session = await requireAuth();
	if (config.features.organizationsMode !== "forced") {
		return session;
	}
	const orgCount = await countOrganizationsForUser(session.user.id);
	if (orgCount === 0) redirect("/organizations");
	return session;
}

/** Where a member removed from an org lands: the personal home, with a notice. */
const ORG_ACCESS_LOST_REDIRECT = "/dashboard?error=org-access-lost";

type GuardSession = NonNullable<Awaited<ReturnType<typeof getSession>>>;

/**
 * The org was this user's workspace — active on the session or the last
 * active one — so they are a member removed since. A stranger never has
 * it there, so telling them it is gone reveals nothing new.
 */
function wasWorkspaceOf(session: GuardSession, orgId: string): boolean {
	const activeOrganizationId = (
		session.session as { activeOrganizationId?: string | null }
	).activeOrganizationId;
	const lastActiveOrganizationId = (
		session.user as { lastActiveOrganizationId?: string | null }
	).lastActiveOrganizationId;
	return activeOrganizationId === orgId || lastActiveOrganizationId === orgId;
}

/**
 * The user's access to the org behind `slug`. An unknown slug and someone
 * else's org answer the same (`none`), so the response never tells
 * whether an org exists or what it is called; `lost` is a former member —
 * it was their workspace or they had accepted an invitation (QA B21).
 * Cached per request: the `(app)` layout, its metadata and the org layout
 * all ask.
 */
const orgAccess = cache(async (slug: string, session: GuardSession) => {
	const org = await getOrganizationBySlug(slug);
	if (!org) return { status: "none" } as const;
	if (await isOrganizationMember(session.user.id, org.id)) {
		return { status: "member", org } as const;
	}
	if (wasWorkspaceOf(session, org.id)) return { status: "lost" } as const;
	// Better Auth clears the active org once a non-member asks for the org
	// (the shell's refetch after the removal): the accepted invitation
	// outlives both. The cookie cache (5 min) can also predate the switch.
	if (
		await hasAcceptedInvitation({
			email: session.user.email,
			organizationId: org.id,
		})
	) {
		return { status: "lost" } as const;
	}
	const fresh = await auth.api.getSession({
		headers: await headers(),
		query: { disableCookieCache: true },
	});
	return fresh !== null && wasWorkspaceOf(fresh, org.id)
		? ({ status: "lost" } as const)
		: ({ status: "none" } as const);
});

/** `/organizations/<slug>/…` → `<slug>`; null outside an org route. */
const ORG_ROUTE = /^\/organizations\/([^/]+)\/?/;

/**
 * Org routes answer 404 to non-members before the app shell renders. Call
 * it in the `(app)` layout — above every `loading.tsx`, so the status is a
 * real 404 and no org chrome is streamed. Reads the pathname the proxy
 * forwards (`x-pathname`); the org layouts' `requireOrgMembership` still
 * applies without it.
 *
 * A removed member passes: the org layout sends them home. A redirect
 * thrown here, in the shared `(app)` segment, would stay in the client's
 * cached segment and fire again on `/dashboard` itself (QA B01).
 */
export async function notFoundUnlessOrgMember(): Promise<void> {
	const slug = await orgRouteSlug();
	if (!slug) return;
	const session = await requireAuth();
	if ((await orgAccess(slug, session)).status === "none") notFound();
}

/**
 * Whether `notFoundUnlessOrgMember` answers 404 for this request, without
 * throwing — for the `(app)` layout's metadata: a `notFound()` thrown by a
 * layout renders the root 404 page but keeps the route's metadata, so the
 * tab showed the bare app name (QA B25). Signed out: false (the layout
 * redirects to sign-in).
 */
export async function isForeignOrgRoute(): Promise<boolean> {
	const slug = await orgRouteSlug();
	if (!slug) return false;
	const session = await getSession();
	if (!session) return false;
	return (await orgAccess(slug, session)).status === "none";
}

async function orgRouteSlug(): Promise<string | null> {
	const pathname = (await headers()).get("x-pathname") ?? "";
	return pathname.match(ORG_ROUTE)?.[1] ?? null;
}

/**
 * Require authentication AND membership in the organization identified by
 * `slug`. Use this in org-scoped layouts — oRPC procedures still enforce
 * org permissions server-side, but the layout guard keeps the page shell
 * (nav, settings chrome) from rendering for non-members.
 *
 * 404 when the org doesn't exist or the user is not a member; a member
 * removed while it was their workspace goes to the personal home with a
 * notice instead (QA B21).
 */
export async function requireOrgMembership(slug: string) {
	const session = await requireOnboarded();
	const access = await orgAccess(slug, session);
	if (access.status === "lost") await redirectLostMember();
	if (access.status !== "member") notFound();
	const { org } = access;

	// Forced mode: entering an org route implies org context — activate the
	// org on the session so the proxy hint and active-org resolution work
	// without requiring a manual switcher pick. "on" mode keeps the
	// personal/org toggle unchanged (membership != active scope there).
	if (
		config.features.organizationsMode === "forced" &&
		(session.session as { activeOrganizationId?: string | null })
			.activeOrganizationId !== org.id
	) {
		await activateOrganization(org.id);
	}

	return { session, org };
}

/**
 * The viewer's raw member role in the org at `slug`, after the membership
 * guard (`requireOrgMembership`: 404 for non-members, a removed member
 * goes home with the notice).
 */
async function orgRoleForSlug(slug: string) {
	const { session, org } = await requireOrgMembership(slug);
	const role = await getOrganizationMemberRole(org.id, session.user.id);
	if (!role) notFound();
	return { session, org, role };
}

/**
 * Guard for an org settings section page (`settings-sections.ts`): 404
 * for non-members and switched-off sections, a redirect to the org home
 * for a role without the section's `view` permission (a plain member
 * never configures the org). Call it
 * in every section page — layouts do not re-run on client navigation
 * between sibling pages. Reads the member role fresh on every request, so
 * a demotion applies on the next navigation. The section's procedures
 * still check their own permissions server-side.
 */
export async function requireOrgSettingsSection(
	slug: string,
	key: OrgSettingsSectionKey,
) {
	const { session, org, role } = await orgRoleForSlug(slug);
	if (!orgSettingsSection(key).enabled()) notFound();
	if (
		!isOrgSettingsSectionPermitted(key, (permission) =>
			orgCan(role, permission),
		)
	) {
		redirect(orgHomeHref(slug));
	}
	return { session, org, role };
}

/**
 * `/organizations/<slug>/settings` → the first section the viewer sees,
 * the org home when they see none (a plain member).
 */
export async function redirectToFirstOrgSettingsSection(
	slug: string,
): Promise<never> {
	const { role } = await orgRoleForSlug(slug);
	const section = firstVisibleOrgSettingsSection((permission) =>
		orgCan(role, permission),
	);
	redirect(
		section ? orgSettingsSectionHref(slug, section.key) : orgHomeHref(slug),
	);
}

/**
 * Org settings gate for the `[slug]` layout — above that segment's
 * `loading.tsx` and every one below it, so a refusal is a real 307 before
 * any HTML (no flash), not a streamed redirect. Reads the request path
 * (`x-pathname`): outside org settings it does nothing; the settings index
 * goes to the first visible section (or the org home); a switched-off
 * section is a 404; a section the role may not view redirects to the org
 * home — never a settings path, so the redirect cannot repeat. The page
 * guards (`requireOrgSettingsSection`) stay for soft navigations, which
 * keep the layout cached (QA N10).
 */
export async function requireOrgSettingsGate(): Promise<void> {
	const pathname = (await headers()).get("x-pathname") ?? "";
	const gate = orgSettingsGateForPath(pathname);
	if (!gate) return;
	if (gate.section === null) {
		await redirectToFirstOrgSettingsSection(gate.slug);
		return;
	}
	await requireOrgSettingsSection(gate.slug, gate.section.key);
}

/**
 * Sends a removed member home with the notice. Forced mode has no personal
 * home: `/dashboard` redirects on into an org with the query of its own
 * request — but a soft navigation renders the redirect target inside the
 * original request, whose query has no notice (QA N10). So forced mode
 * goes straight to the org they still have (or the picker), notice
 * included.
 */
async function redirectLostMember(): Promise<never> {
	if (config.features.organizationsMode === "forced") {
		// Imported here: org-route imports this module.
		const { redirectToOrgRoute } = await import("./org-route");
		return redirectToOrgRoute("dashboard", { error: "org-access-lost" });
	}
	redirect(ORG_ACCESS_LOST_REDIRECT);
}

/**
 * Sets the active org once per request — the `[slug]` layout and the page
 * both call `requireOrgMembership` on a hard load (QA N10).
 */
const activateOrganization = cache(async (organizationId: string) => {
	try {
		await auth.api.setActiveOrganization({
			headers: await headers(),
			body: { organizationId },
		});
	} catch {
		// Membership is already proven — a failed active-org update
		// must not block the route.
	}
});

/**
 * Whether Better Auth still knows a password-reset token (unused, not
 * expired). Asks its own link endpoint (`GET /reset-password/:token`),
 * which only checks the token and redirects — with the token when it is
 * valid, with `error=INVALID_TOKEN` otherwise. Nothing is consumed.
 */
export async function isPasswordResetTokenValid(
	token: string,
): Promise<boolean> {
	try {
		const response = await auth.api.requestPasswordResetCallback({
			params: { token },
			query: { callbackURL: "/auth/reset-password" },
			asResponse: true,
		});
		const location = response.headers.get("location");
		if (!location) return false;
		return (
			new URL(location, "http://localhost").searchParams.get("token") === token
		);
	} catch {
		return false;
	}
}

/**
 * The session read past Better Auth's cookie cache — for a page that must
 * see a change made moments before (the email change landing page).
 */
export async function getFreshSession() {
	return auth.api.getSession({
		headers: await headers(),
		query: { disableCookieCache: true },
	});
}

/**
 * Get the current user (server-side only)
 * Returns null if not authenticated
 */
export async function getCurrentUser() {
	const session = await getSession();
	return session?.user ?? null;
}
