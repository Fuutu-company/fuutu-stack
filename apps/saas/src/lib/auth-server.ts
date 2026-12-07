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
 * An expired impersonation, or one whose admin lost access, ends here;
 * `endedImpersonation` tells `requireAuth` to sign out.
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

/** The current session (cached per request); an ended impersonation counts as signed out. */
export const getSession = cache(async () => (await resolveSession()).session);

/** Redirect to sign-in unless signed in; use in server layouts. Docs: authentication/protect-pages */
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

/** Sign-in / sign-up only: a signed-in visitor goes on; a signed OAuth request (`sig`) keeps the page. */
export async function redirectIfSignedIn(
	params: Record<string, string | string[] | undefined>,
) {
	const target = getSignedInRedirect(params);
	if (target === null) return;
	const session = await getSession();
	if (!session) return;
	redirect(target);
}

/** Render hint for the sidebar's first paint, never an access check (the admin layout runs `requireAdmin()`). */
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
 * Role, ban and session row are re-read from the DB: a demotion, ban or
 * revoked session must not survive the cookie cache.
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
 * Auth plus finished onboarding. Depends on the user only, never the pathname:
 * a layout redirect stays in the client's cached segment, so `/onboarding`
 * lives in its own route group outside this layout.
 */
export async function requireOnboarded() {
	const session = await requireAuth();
	let user = session.user as UserWithRole & { onboardingComplete?: boolean };
	if (user.onboardingComplete === false) {
		// Cookie cache (5 min) can still say false after the wizard finished; re-check fresh.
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

/** The `/onboarding` gate: a user who finished it goes to the post-sign-in page. */
export async function requireUnfinishedOnboarding() {
	const session = await requireAuth();
	const user = session.user as { onboardingComplete?: boolean };
	if (user.onboardingComplete === true) {
		redirect(authConfig.redirects.afterSignIn);
	}
	return session;
}

/**
 * Forced mode only: at least one membership, else `/organizations`. Depends on
 * the user only (layouts don't re-render on soft navigation). The proxy check is
 * a hint; this DB check is the real gate. Docs: organizations/modes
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

const ORG_ACCESS_LOST_REDIRECT = "/dashboard?error=org-access-lost";

type GuardSession = NonNullable<Awaited<ReturnType<typeof getSession>>>;

/** Was active or last-active for this user, so they were removed; telling them reveals nothing new. */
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
 * Unknown slug and someone else's org both answer `none`, so existence never
 * leaks; `lost` is a former member. Cached per request.
 */
const orgAccess = cache(async (slug: string, session: GuardSession) => {
	const org = await getOrganizationBySlug(slug);
	if (!org) return { status: "none" } as const;
	if (await isOrganizationMember(session.user.id, org.id)) {
		return { status: "member", org } as const;
	}
	if (wasWorkspaceOf(session, org.id)) return { status: "lost" } as const;
	// Better Auth clears the active org once a non-member asks for it; the
	// accepted invitation outlives that, and the cookie cache can predate it.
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

const ORG_ROUTE = /^\/organizations\/([^/]+)\/?/;

/**
 * Real 404 for non-members before the shell streams; call in the `(app)`
 * layout. A removed member passes: a redirect here would stick in the shared
 * cached segment, so the org layout sends them home instead.
 */
export async function notFoundUnlessOrgMember(): Promise<void> {
	const slug = await orgRouteSlug();
	if (!slug) return;
	const session = await requireAuth();
	if ((await orgAccess(slug, session)).status === "none") notFound();
}

/**
 * Whether `notFoundUnlessOrgMember` would 404, without throwing — for the
 * `(app)` layout's metadata, which a layout `notFound()` keeps.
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
 * Auth plus membership of `slug`'s org, for org-scoped layouts. 404 for
 * non-members; a removed member goes home with a notice.
 */
export async function requireOrgMembership(slug: string) {
	const session = await requireOnboarded();
	const access = await orgAccess(slug, session);
	if (access.status === "lost") await redirectLostMember();
	if (access.status !== "member") notFound();
	const { org } = access;

	// Forced mode: an org route activates that org on the session ("on" mode keeps the toggle).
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
 * The viewer's member role in the org at `slug`, after the membership guard.
 */
async function orgRoleForSlug(slug: string) {
	const { session, org } = await requireOrgMembership(slug);
	const role = await getOrganizationMemberRole(org.id, session.user.id);
	if (!role) notFound();
	return { session, org, role };
}

/**
 * Guard for an org settings section page: 404 for non-members and switched-off
 * sections, a redirect to the org home for a role without the section's `view`
 * permission. Call it in every section page (layouts don't re-run on soft
 * navigation); the role is read fresh, so a demotion applies on the next request.
 * Docs: organizations/rbac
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

/** `/organizations/<slug>/settings` → the first section the viewer sees, else the org home. */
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
 * Org settings gate for the `[slug]` layout: runs above `loading.tsx`, so a
 * refusal is a real 307 before any HTML. It redirects to the org home, never a
 * settings path, so it cannot loop. Pages keep `requireOrgSettingsSection`
 * for soft navigations.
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
 * Forced mode has no personal home, and a soft navigation drops the redirect's
 * query, so go straight to a remaining org with the notice.
 */
async function redirectLostMember(): Promise<never> {
	if (config.features.organizationsMode === "forced") {
		// Dynamic import: org-route imports this module.
		const { redirectToOrgRoute } = await import("./org-route");
		return redirectToOrgRoute("dashboard", { error: "org-access-lost" });
	}
	redirect(ORG_ACCESS_LOST_REDIRECT);
}

/** Once per request: the `[slug]` layout and the page both call `requireOrgMembership`. */
const activateOrganization = cache(async (organizationId: string) => {
	try {
		await auth.api.setActiveOrganization({
			headers: await headers(),
			body: { organizationId },
		});
	} catch {
		// Membership is already proven; a failed update must not block the route.
	}
});

/**
 * Asks Better Auth's link endpoint, which redirects with the token only when it
 * is valid; nothing is consumed.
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

/** Bypasses the cookie cache, for a page that must see a change made moments before. */
export async function getFreshSession() {
	return auth.api.getSession({
		headers: await headers(),
		query: { disableCookieCache: true },
	});
}

export async function getCurrentUser() {
	const session = await getSession();
	return session?.user ?? null;
}
