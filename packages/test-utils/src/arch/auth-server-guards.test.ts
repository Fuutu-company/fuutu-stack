import { createRequire } from "node:module";
import { join } from "node:path";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { authConfig } from "../../../auth/src/config";

/**
 * Server guards of the SaaS app (`apps/saas/src/lib/auth-server.ts`):
 * a temporary ban ends at `banExpires`, an impersonation session ends
 * after `authConfig.admin.impersonationMinutes` (signed out server-side),
 * the admin area is closed to impersonation sessions, and an org route
 * answers 404 to anyone who is not a member of that org.
 */

const SAAS = join(import.meta.dirname, "../../../../apps/saas");
const AUTH_SERVER = join(SAAS, "src/lib/auth-server.ts");
// Modules are mocked by the path the app resolves them to — this package
// does not depend on them itself.
const resolveFromApp = createRequire(join(SAAS, "package.json")).resolve;

class RedirectSignal extends Error {
	constructor(readonly to: string) {
		super(`redirect:${to}`);
	}
}

class NotFoundSignal extends Error {
	constructor() {
		super("not-found");
	}
}

const mocks = vi.hoisted(() => ({
	getSession: vi.fn(),
	signOut: vi.fn(),
	endExpiredImpersonation: vi.fn(),
	endImpersonationIfAccessLost: vi.fn(),
	getOrganizationBySlug: vi.fn(),
	isOrganizationMember: vi.fn(),
	getOrganizationMemberRole: vi.fn(),
	getFullOrganization: vi.fn(),
	requestPasswordResetCallback: vi.fn(),
	getUserAccessState: vi.fn(),
	isUserSessionLive: vi.fn(),
	hasAcceptedInvitation: vi.fn(),
	countOrganizationsForUser: vi.fn(),
	listMembershipsForUser: vi.fn(),
	pathname: "/dashboard",
}));

type AuthServer = {
	getSession: () => Promise<unknown>;
	requireAuth: () => Promise<unknown>;
	requireAdmin: () => Promise<unknown>;
	requireOnboarded: () => Promise<unknown>;
	requireUnfinishedOnboarding: () => Promise<unknown>;
	requireOrg: () => Promise<unknown>;
	requireOrgMembership: (slug: string) => Promise<{ org: { id: string } }>;
	notFoundUnlessOrgMember: () => Promise<void>;
	isForeignOrgRoute: () => Promise<boolean>;
	requireOrgSettingsSection: (
		slug: string,
		key: string,
	) => Promise<{ org: { id: string }; role: string }>;
	redirectToFirstOrgSettingsSection: (slug: string) => Promise<never>;
	requireOrgSettingsGate: () => Promise<void>;
	isPasswordResetTokenValid: (token: string) => Promise<boolean>;
};
let authServer: AuthServer;

beforeAll(async () => {
	vi.doMock(resolveFromApp("@fuutu/auth"), () => ({
		auth: {
			api: {
				getSession: mocks.getSession,
				signOut: mocks.signOut,
				getFullOrganization: mocks.getFullOrganization,
				setActiveOrganization: vi.fn(),
				requestPasswordResetCallback: mocks.requestPasswordResetCallback,
			},
		},
	}));
	vi.doMock(resolveFromApp("@fuutu/auth/impersonation-expiry"), () => ({
		endExpiredImpersonation: mocks.endExpiredImpersonation,
	}));
	vi.doMock(resolveFromApp("@fuutu/auth/impersonation-access"), () => ({
		endImpersonationIfAccessLost: mocks.endImpersonationIfAccessLost,
	}));
	vi.doMock(resolveFromApp("@fuutu/db"), () => ({
		countOrganizationsForUser: mocks.countOrganizationsForUser,
		getOrganizationBySlug: mocks.getOrganizationBySlug,
		isOrganizationMember: mocks.isOrganizationMember,
		getOrganizationMemberRole: mocks.getOrganizationMemberRole,
		getUserAccessState: mocks.getUserAccessState,
		isUserSessionLive: mocks.isUserSessionLive,
		hasAcceptedInvitation: mocks.hasAcceptedInvitation,
		listMembershipsForUser: mocks.listMembershipsForUser,
	}));
	vi.doMock(resolveFromApp("next/headers"), () => ({
		headers: async () =>
			new Headers({ cookie: "session=1", "x-pathname": mocks.pathname }),
	}));
	vi.doMock(resolveFromApp("next/navigation"), () => ({
		redirect: (to: string) => {
			throw new RedirectSignal(to);
		},
		notFound: () => {
			throw new NotFoundSignal();
		},
	}));
	// No request scope in tests — `cache` must not memoize across cases.
	vi.doMock(resolveFromApp("react"), () => ({
		cache: <T>(fn: T) => fn,
	}));
	authServer = (await import(/* @vite-ignore */ AUTH_SERVER)) as AuthServer;
}, 30_000);

const MINUTE = 60_000;
const IMPERSONATION_MS = 60 * MINUTE;

function session(
	user: Record<string, unknown>,
	inner: Record<string, unknown> = {},
) {
	return {
		user: { id: "user-2", email: "ada@fuutu.local", role: "user", ...user },
		session: {
			id: "sess-1",
			createdAt: new Date(),
			impersonatedBy: null,
			...inner,
		},
	};
}

async function redirectOf(run: () => Promise<unknown>): Promise<string | null> {
	try {
		await run();
		return null;
	} catch (err) {
		if (err instanceof RedirectSignal) return err.to;
		throw err;
	}
}

beforeEach(() => {
	mocks.getSession.mockReset();
	mocks.signOut.mockReset();
	mocks.endExpiredImpersonation.mockReset();
	mocks.endImpersonationIfAccessLost.mockReset().mockResolvedValue(false);
	mocks.getOrganizationBySlug.mockReset();
	mocks.isOrganizationMember.mockReset();
	mocks.hasAcceptedInvitation.mockReset().mockResolvedValue(false);
	mocks.getOrganizationMemberRole.mockReset();
	mocks.getFullOrganization.mockReset();
	mocks.pathname = "/dashboard";
});

const EXPIRED_IMPERSONATION = {
	id: "sess-1",
	userId: "user-2",
	impersonatedBy: "admin-1",
	createdAt: new Date(Date.now() - 2 * 60 * 60_000),
};

describe("requireAuth", () => {
	it("sends a running ban to the suspended page", async () => {
		mocks.getSession.mockResolvedValue(
			session({ banned: true, banExpires: new Date(Date.now() + MINUTE) }),
		);
		expect(await redirectOf(authServer.requireAuth)).toBe("/auth/suspended");
	});

	it("lets a user in once a temporary ban has expired", async () => {
		mocks.getSession.mockResolvedValue(
			session({ banned: true, banExpires: new Date(Date.now() - MINUTE) }),
		);
		expect(await redirectOf(authServer.requireAuth)).toBeNull();
	});

	it("signs an expired impersonation out and sends it to sign-in", async () => {
		mocks.getSession.mockResolvedValue(
			session(
				{},
				{
					impersonatedBy: "admin-1",
					createdAt: new Date(Date.now() - IMPERSONATION_MS - MINUTE),
				},
			),
		);
		expect(await redirectOf(authServer.requireAuth)).toBe(
			authConfig.redirects.afterSignOut,
		);
		expect(mocks.signOut).toHaveBeenCalledWith({
			headers: expect.any(Headers),
		});
	});

	it("ends the expired impersonation (row deleted and audited) before signing out", async () => {
		mocks.getSession.mockResolvedValue(session({}, EXPIRED_IMPERSONATION));
		await redirectOf(authServer.requireAuth);
		expect(mocks.endExpiredImpersonation).toHaveBeenCalledWith(
			expect.objectContaining({ id: "sess-1", impersonatedBy: "admin-1" }),
		);
		expect(
			mocks.endExpiredImpersonation.mock.invocationCallOrder[0],
		).toBeLessThan(mocks.signOut.mock.invocationCallOrder[0] ?? 0);
	});

	it("still redirects when the expired session is already gone", async () => {
		mocks.getSession.mockResolvedValue(
			session(
				{},
				{
					impersonatedBy: "admin-1",
					createdAt: new Date(Date.now() - IMPERSONATION_MS - MINUTE),
				},
			),
		);
		mocks.signOut.mockRejectedValue(new Error("session not found"));
		expect(await redirectOf(authServer.requireAuth)).toBe(
			authConfig.redirects.afterSignOut,
		);
	});

	it("signs a lost-access impersonation out like an expired one", async () => {
		mocks.getSession.mockResolvedValue(
			session({}, { impersonatedBy: "admin-1", createdAt: new Date() }),
		);
		mocks.endImpersonationIfAccessLost.mockResolvedValue(true);
		expect(await redirectOf(authServer.requireAuth)).toBe(
			authConfig.redirects.afterSignOut,
		);
		expect(mocks.signOut).toHaveBeenCalledWith({
			headers: expect.any(Headers),
		});
		expect(
			mocks.endImpersonationIfAccessLost.mock.invocationCallOrder[0],
		).toBeLessThan(mocks.signOut.mock.invocationCallOrder[0] ?? 0);
	});

	it("still redirects a lost-access impersonation when sign-out fails", async () => {
		mocks.getSession.mockResolvedValue(
			session({}, { impersonatedBy: "admin-1", createdAt: new Date() }),
		);
		mocks.endImpersonationIfAccessLost.mockResolvedValue(true);
		mocks.signOut.mockRejectedValue(new Error("session not found"));
		expect(await redirectOf(authServer.requireAuth)).toBe(
			authConfig.redirects.afterSignOut,
		);
	});

	it("keeps an impersonation inside its window", async () => {
		mocks.getSession.mockResolvedValue(
			session({}, { impersonatedBy: "admin-1", createdAt: new Date() }),
		);
		expect(await redirectOf(authServer.requireAuth)).toBeNull();
		expect(mocks.signOut).not.toHaveBeenCalled();
	});
});

describe("getSession", () => {
	it("reports an expired impersonation as signed out (no sign-in redirect loop)", async () => {
		mocks.getSession.mockResolvedValue(
			session(
				{},
				{
					impersonatedBy: "admin-1",
					createdAt: new Date(Date.now() - IMPERSONATION_MS - MINUTE),
				},
			),
		);
		expect(await authServer.getSession()).toBeNull();
		// The sign-in page reads getSession — no sign-out side effect there.
		expect(mocks.signOut).not.toHaveBeenCalled();
	});

	it("ends the expired impersonation's session row (audited once)", async () => {
		mocks.getSession.mockResolvedValue(session({}, EXPIRED_IMPERSONATION));
		await authServer.getSession();
		expect(mocks.endExpiredImpersonation).toHaveBeenCalledWith(
			expect.objectContaining({ id: "sess-1", impersonatedBy: "admin-1" }),
		);
	});

	it("leaves sessions inside the window alone", async () => {
		mocks.getSession.mockResolvedValue(
			session({}, { impersonatedBy: "admin-1", createdAt: new Date() }),
		);
		expect(await authServer.getSession()).not.toBeNull();
		expect(mocks.endExpiredImpersonation).not.toHaveBeenCalled();
	});
	it("reports an impersonation whose admin lost access as signed out", async () => {
		const current = session(
			{},
			{ impersonatedBy: "admin-1", createdAt: new Date() },
		);
		mocks.getSession.mockResolvedValue(current);
		mocks.endImpersonationIfAccessLost.mockResolvedValue(true);
		expect(await authServer.getSession()).toBeNull();
		// Ends it (row deleted, audited once) — a restored role cannot revive it.
		expect(mocks.endImpersonationIfAccessLost).toHaveBeenCalledWith(
			current.session,
		);
	});
});

describe("requireAdmin", () => {
	beforeEach(() => {
		mocks.getUserAccessState.mockImplementation(async (id: string) => ({
			id,
			email: "ada@fuutu.local",
			role: "admin",
			banned: false,
			banExpires: null,
		}));
		mocks.isUserSessionLive.mockResolvedValue(true);
	});

	it("lets a system admin in", async () => {
		mocks.getSession.mockResolvedValue(session({ role: "admin" }));
		expect(await redirectOf(authServer.requireAdmin)).toBeNull();
	});

	it("keeps a non-admin out", async () => {
		mocks.getSession.mockResolvedValue(session({ role: "user" }));
		expect(await redirectOf(authServer.requireAdmin)).toBe(
			"/dashboard?error=forbidden",
		);
	});

	it("keeps a revoked admin session out (row gone, cookie cache still valid)", async () => {
		mocks.getSession.mockResolvedValue(session({ role: "admin" }));
		mocks.isUserSessionLive.mockResolvedValue(false);
		expect(await redirectOf(authServer.requireAdmin)).toBe(
			"/dashboard?error=forbidden",
		);
		expect(mocks.isUserSessionLive).toHaveBeenCalledWith({
			userId: "user-2",
			sessionId: "sess-1",
		});
	});

	it("keeps an admin demoted since the session was cached out", async () => {
		mocks.getSession.mockResolvedValue(session({ role: "admin" }));
		mocks.getUserAccessState.mockResolvedValue({
			id: "user-2",
			email: "ada@fuutu.local",
			role: "user",
			banned: false,
			banExpires: null,
		});
		expect(await redirectOf(authServer.requireAdmin)).toBe(
			"/dashboard?error=forbidden",
		);
	});

	it("keeps an admin banned since the session was cached out", async () => {
		mocks.getSession.mockResolvedValue(session({ role: "admin" }));
		mocks.getUserAccessState.mockResolvedValue({
			id: "user-2",
			email: "ada@fuutu.local",
			role: "admin",
			banned: true,
			banExpires: null,
		});
		expect(await redirectOf(authServer.requireAdmin)).toBe(
			"/dashboard?error=forbidden",
		);
	});

	it("keeps an impersonation session out of the admin area", async () => {
		mocks.getSession.mockResolvedValue(
			session(
				{ role: "admin" },
				{ impersonatedBy: "admin-9", createdAt: new Date() },
			),
		);
		expect(await redirectOf(authServer.requireAdmin)).toBe(
			"/dashboard?error=forbidden",
		);
	});
});

async function outcome(run: () => Promise<unknown>): Promise<string> {
	try {
		await run();
		return "rendered";
	} catch (err) {
		if (err instanceof NotFoundSignal) return "404";
		if (err instanceof RedirectSignal) return `redirect:${err.to}`;
		throw err;
	}
}

describe("requireOnboarded (the (app) layout gate)", () => {
	// Layouts are not re-rendered on soft navigation: a redirect the (app)
	// layout streamed once stays in the client's cached (app) segment. A
	// gate that depends on the pathname re-throws that cached redirect on
	// /onboarding itself — an endless `/onboarding?_rsc=` loop (QA B01).
	// The gate answers by user state alone; /onboarding lives outside (app).
	it("sends an unfinished user to /onboarding whatever the pathname", async () => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: false }));
		for (const pathname of ["/dashboard", "/onboarding", ""]) {
			mocks.pathname = pathname;
			expect(await redirectOf(authServer.requireOnboarded)).toBe("/onboarding");
		}
	});

	it("lets a finished user in", async () => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
		expect(await redirectOf(authServer.requireOnboarded)).toBeNull();
	});

	it("re-reads a stale cookie cache before redirecting", async () => {
		mocks.getSession
			.mockResolvedValueOnce(session({ onboardingComplete: false }))
			.mockResolvedValueOnce(session({ onboardingComplete: true }));
		expect(await redirectOf(authServer.requireOnboarded)).toBeNull();
	});
});

// QA N10 (forced): a soft navigation renders the redirect target in the
// same request, so `/dashboard?error=…` lost its query in the forced
// `/dashboard` layout (it reads the query from the original request).
// The guard sends the removed member straight into an org they still have.
describe("requireOrgMembership (forced organizations, lost access)", () => {
	let features: { organizationsMode: string };
	let mode: string;
	beforeAll(async () => {
		const mod = (await import(
			/* @vite-ignore */ resolveFromApp("@fuutu/config")
		)) as { config: { features: { organizationsMode: string } } };
		features = mod.config.features;
	});
	beforeEach(() => {
		mode = features.organizationsMode;
		features.organizationsMode = "forced";
		mocks.getOrganizationBySlug.mockResolvedValue({
			id: "org-acme",
			name: "Acme",
			slug: "acme",
		});
		mocks.isOrganizationMember.mockResolvedValue(false);
		mocks.getSession.mockResolvedValue(
			session(
				{ onboardingComplete: true },
				{ activeOrganizationId: "org-acme" },
			),
		);
		mocks.listMembershipsForUser.mockReset();
	});
	afterEach(() => {
		features.organizationsMode = mode;
	});

	it("goes straight to the org they still have, with the notice", async () => {
		mocks.listMembershipsForUser.mockResolvedValue([
			{ id: "org-own", slug: "own" },
		]);
		expect(
			await redirectOf(() => authServer.requireOrgMembership("acme")),
		).toBe("/organizations/own/dashboard?error=org-access-lost");
	});

	it("goes to the org picker with the notice when they have none", async () => {
		mocks.listMembershipsForUser.mockResolvedValue([]);
		expect(
			await redirectOf(() => authServer.requireOrgMembership("acme")),
		).toBe("/organizations?error=org-access-lost");
	});
});

describe("requireOrg (forced organizations)", () => {
	let features: { organizationsMode: string };
	let mode: string;
	beforeAll(async () => {
		const mod = (await import(
			/* @vite-ignore */ resolveFromApp("@fuutu/config")
		)) as { config: { features: { organizationsMode: string } } };
		features = mod.config.features;
	});
	beforeEach(() => {
		mode = features.organizationsMode;
		features.organizationsMode = "forced";
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
		mocks.countOrganizationsForUser.mockReset().mockResolvedValue(0);
	});
	afterEach(() => {
		features.organizationsMode = mode;
	});

	// Layouts are not re-rendered on soft navigation (QA B01): a gate that
	// reads the pathname answers for the first page only — signing in
	// looped on `/organizations?_rsc=`, and /settings → /dashboard skipped
	// the gate (QA B4-3). It answers by user state alone; /organizations
	// and the account settings sit outside its layout, (app)/(org-required)
	// — checked in app-org-gate.test.ts, which also keeps the account
	// settings regression (c2c451e3: no account deletion without an org).
	it("sends a user without an organization to /organizations whatever the pathname", async () => {
		for (const pathname of ["/dashboard", "/organizations", "/settings", ""]) {
			mocks.pathname = pathname;
			expect(await redirectOf(authServer.requireOrg)).toBe("/organizations");
		}
	});

	it("lets a member of an organization in", async () => {
		mocks.countOrganizationsForUser.mockResolvedValue(1);
		mocks.pathname = "/dashboard";
		expect(await redirectOf(authServer.requireOrg)).toBeNull();
	});
});

describe("requireUnfinishedOnboarding (the /onboarding layout)", () => {
	it("sends a finished user to the post-sign-in page (QA B13)", async () => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
		expect(await redirectOf(authServer.requireUnfinishedOnboarding)).toBe(
			authConfig.redirects.afterSignIn,
		);
	});

	it("lets an unfinished user in", async () => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: false }));
		expect(await redirectOf(authServer.requireUnfinishedOnboarding)).toBeNull();
	});

	it("sends a signed-out visitor to sign-in", async () => {
		mocks.getSession.mockResolvedValue(null);
		expect(await redirectOf(authServer.requireUnfinishedOnboarding)).toBe(
			"/auth/sign-in",
		);
	});
});

const ACME = { id: "org-acme", name: "Acme", slug: "acme" };

describe("requireOrgMembership", () => {
	// "on" mode: a removed member lands on the personal /dashboard (forced
	// mode goes into an org — the describe above). The kit suite also runs
	// in apps that force organizations.
	let features: { organizationsMode: string };
	let mode: string;
	beforeAll(async () => {
		const mod = (await import(
			/* @vite-ignore */ resolveFromApp("@fuutu/config")
		)) as { config: { features: { organizationsMode: string } } };
		features = mod.config.features;
	});
	beforeEach(() => {
		mode = features.organizationsMode;
		features.organizationsMode = "on";
	});
	afterEach(() => {
		features.organizationsMode = mode;
	});

	beforeEach(() => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
	});

	it("answers 404 to a signed-in user who is not a member", async () => {
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(false);
		// Better Auth's getFullOrganization throws 403 for non-members — the
		// org error boundary then showed "Something went wrong" in the shell.
		mocks.getFullOrganization.mockRejectedValue(new Error("FORBIDDEN"));
		expect(await outcome(() => authServer.requireOrgMembership("acme"))).toBe(
			"404",
		);
		expect(mocks.isOrganizationMember).toHaveBeenCalledWith("user-2", ACME.id);
	});

	it("answers the same 404 for an unknown slug", async () => {
		mocks.getOrganizationBySlug.mockResolvedValue(null);
		expect(await outcome(() => authServer.requireOrgMembership("nobody"))).toBe(
			"404",
		);
	});

	it("lets a member in", async () => {
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(true);
		const result = await authServer.requireOrgMembership("acme");
		expect(result.org).toEqual(ACME);
	});

	// A member removed while the org was their workspace still has it as
	// the session's (or last) active org — a stranger never does (QA B21).
	it("sends a removed member home with a notice instead of a bare 404", async () => {
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(false);
		mocks.getSession.mockResolvedValue(
			session({ onboardingComplete: true }, { activeOrganizationId: ACME.id }),
		);
		expect(await outcome(() => authServer.requireOrgMembership("acme"))).toBe(
			"redirect:/dashboard?error=org-access-lost",
		);
		mocks.getSession.mockResolvedValue(
			session({ onboardingComplete: true, lastActiveOrganizationId: ACME.id }),
		);
		expect(await outcome(() => authServer.requireOrgMembership("acme"))).toBe(
			"redirect:/dashboard?error=org-access-lost",
		);
	});

	it("reads past a cookie cache older than the org switch", async () => {
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(false);
		const cached = session({ onboardingComplete: true });
		const fresh = session(
			{ onboardingComplete: true, lastActiveOrganizationId: ACME.id },
			{ activeOrganizationId: ACME.id },
		);
		mocks.getSession.mockImplementation(
			async (input: { query?: { disableCookieCache?: boolean } }) =>
				input.query?.disableCookieCache ? fresh : cached,
		);
		expect(await outcome(() => authServer.requireOrgMembership("acme"))).toBe(
			"redirect:/dashboard?error=org-access-lost",
		);
	});

	// Better Auth clears the active org when a non-member asks for the org
	// (the shell's get-full-organization after the removal) — the accepted
	// invitation still tells a former member from a stranger.
	it("recognises a removed member by the accepted invitation once the active org was cleared", async () => {
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(false);
		mocks.hasAcceptedInvitation.mockResolvedValue(true);
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
		expect(await outcome(() => authServer.requireOrgMembership("acme"))).toBe(
			"redirect:/dashboard?error=org-access-lost",
		);
		expect(mocks.hasAcceptedInvitation).toHaveBeenCalledWith({
			email: "ada@fuutu.local",
			organizationId: ACME.id,
		});
	});

	it("keeps the 404 for a non-member whose workspace is another org", async () => {
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(false);
		mocks.getSession.mockResolvedValue(
			session(
				{ onboardingComplete: true, lastActiveOrganizationId: "org-other" },
				{ activeOrganizationId: "org-other" },
			),
		);
		expect(await outcome(() => authServer.requireOrgMembership("acme"))).toBe(
			"404",
		);
	});
});

describe("notFoundUnlessOrgMember (app layout, before the shell renders)", () => {
	beforeEach(() => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
	});

	it("answers 404 for another org's page", async () => {
		mocks.pathname = "/organizations/acme/settings/billing";
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(false);
		expect(await outcome(authServer.notFoundUnlessOrgMember)).toBe("404");
	});

	// The redirect home belongs to the org layout: thrown here, in the
	// shared (app) segment, the client would cache it and re-throw it on
	// /dashboard itself — the QA B01 loop.
	it("lets a removed member through to the org layout, which sends them home", async () => {
		mocks.pathname = "/organizations/acme/dashboard";
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(false);
		mocks.getSession.mockResolvedValue(
			session({ onboardingComplete: true }, { activeOrganizationId: ACME.id }),
		);
		expect(await outcome(authServer.notFoundUnlessOrgMember)).toBe("rendered");
	});

	it("renders a member's org page", async () => {
		mocks.pathname = "/organizations/acme/dashboard";
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(true);
		expect(await outcome(authServer.notFoundUnlessOrgMember)).toBe("rendered");
	});

	it("leaves routes outside an org alone", async () => {
		for (const pathname of ["/dashboard", "/organizations", "/settings"]) {
			mocks.pathname = pathname;
			expect(await outcome(authServer.notFoundUnlessOrgMember)).toBe(
				"rendered",
			);
		}
		expect(mocks.getOrganizationBySlug).not.toHaveBeenCalled();
	});
});

// The (app) layout's metadata gives that 404 its title: a notFound() thrown
// by the layout keeps the route's metadata (QA B25). Same answer, no throw.
describe("isForeignOrgRoute (the app layout's 404 title)", () => {
	beforeEach(() => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
	});

	it("is true for another org's page", async () => {
		mocks.pathname = "/organizations/acme/dashboard";
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(false);
		expect(await authServer.isForeignOrgRoute()).toBe(true);
	});

	it("is true for an unknown org slug", async () => {
		mocks.pathname = "/organizations/nope/dashboard";
		mocks.getOrganizationBySlug.mockResolvedValue(null);
		expect(await authServer.isForeignOrgRoute()).toBe(true);
	});

	it("is false for a member's org page and for a removed member", async () => {
		mocks.pathname = "/organizations/acme/dashboard";
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(true);
		expect(await authServer.isForeignOrgRoute()).toBe(false);

		mocks.isOrganizationMember.mockResolvedValue(false);
		mocks.getSession.mockResolvedValue(
			session({ onboardingComplete: true }, { activeOrganizationId: ACME.id }),
		);
		expect(await authServer.isForeignOrgRoute()).toBe(false);
	});

	it("is false outside an org and when signed out", async () => {
		mocks.pathname = "/dashboard";
		expect(await authServer.isForeignOrgRoute()).toBe(false);
		mocks.pathname = "/organizations/acme/dashboard";
		mocks.getSession.mockResolvedValue(null);
		expect(await authServer.isForeignOrgRoute()).toBe(false);
	});
});

describe("org settings sections (requireOrgSettingsSection)", () => {
	// A plain member never configures the org: refused sections land on
	// the org home (owner decision 2026-12-06).
	const HOME = "/organizations/acme/dashboard";
	const ADMIN_SECTIONS = [
		"general",
		"members",
		"apiKeys",
		"auditLog",
		"danger",
	] as const;

	beforeEach(() => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(true);
	});

	it("sends a member who deep-links any settings section to the org home", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue("member");
		for (const key of ADMIN_SECTIONS) {
			expect(
				await redirectOf(() =>
					authServer.requireOrgSettingsSection("acme", key),
				),
			).toBe(HOME);
		}
	});

	it("lets an admin into every section but the danger zone", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue("admin");
		for (const key of ADMIN_SECTIONS.filter((k) => k !== "danger")) {
			expect(
				await redirectOf(() =>
					authServer.requireOrgSettingsSection("acme", key),
				),
			).toBeNull();
		}
		expect(
			await redirectOf(() =>
				authServer.requireOrgSettingsSection("acme", "danger"),
			),
		).toBe(HOME);
	});

	it("lets the owner into the danger zone", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue("owner");
		expect(
			await redirectOf(() =>
				authServer.requireOrgSettingsSection("acme", "danger"),
			),
		).toBeNull();
	});

	it("answers 404 to a non-member and for an unknown org", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue(null);
		mocks.isOrganizationMember.mockResolvedValue(false);
		expect(
			await outcome(() =>
				authServer.requireOrgSettingsSection("acme", "general"),
			),
		).toBe("404");
		mocks.getOrganizationBySlug.mockResolvedValue(null);
		expect(
			await outcome(() =>
				authServer.requireOrgSettingsSection("nobody", "general"),
			),
		).toBe("404");
	});

	it("re-reads the role on every call (a demoted admin is sent away)", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValueOnce("admin");
		expect(
			await redirectOf(() =>
				authServer.requireOrgSettingsSection("acme", "general"),
			),
		).toBeNull();
		mocks.getOrganizationMemberRole.mockResolvedValueOnce("member");
		expect(
			await redirectOf(() =>
				authServer.requireOrgSettingsSection("acme", "general"),
			),
		).toBe(HOME);
	});

	it("the settings index lands on the first section the role sees, members on the org home", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue("member");
		expect(
			await redirectOf(() =>
				authServer.redirectToFirstOrgSettingsSection("acme"),
			),
		).toBe(HOME);
		// Admins keep landing on General, as before.
		mocks.getOrganizationMemberRole.mockResolvedValue("owner");
		expect(
			await redirectOf(() =>
				authServer.redirectToFirstOrgSettingsSection("acme"),
			),
		).toBe("/organizations/acme/settings/general");
	});
});

// The [slug] layout gate: above every org loading.tsx, so a refusal is a
// real 307 before any HTML — no flash of the settings shell.
describe("requireOrgSettingsGate ([slug] layout)", () => {
	const HOME = "/organizations/acme/dashboard";

	beforeEach(() => {
		mocks.getSession.mockResolvedValue(session({ onboardingComplete: true }));
		mocks.getOrganizationBySlug.mockResolvedValue(ACME);
		mocks.isOrganizationMember.mockResolvedValue(true);
	});

	it("redirects a member from every settings path to the org home", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue("member");
		for (const pathname of [
			"/organizations/acme/settings",
			"/organizations/acme/settings/general",
			"/organizations/acme/settings/members",
			"/organizations/acme/settings/api-keys",
			"/organizations/acme/settings/audit-log",
			"/organizations/acme/settings/danger",
		]) {
			mocks.pathname = pathname;
			expect(
				await redirectOf(() => authServer.requireOrgSettingsGate()),
				pathname,
			).toBe(HOME);
		}
	});

	it("lets an admin through and sends the settings index to General", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue("admin");
		mocks.pathname = "/organizations/acme/settings/members";
		expect(
			await redirectOf(() => authServer.requireOrgSettingsGate()),
		).toBeNull();
		mocks.pathname = "/organizations/acme/settings";
		expect(await redirectOf(() => authServer.requireOrgSettingsGate())).toBe(
			"/organizations/acme/settings/general",
		);
	});

	it("leaves app use and unknown settings pages alone", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue("member");
		for (const pathname of [
			"/organizations/acme/dashboard",
			"/organizations/acme/chat",
			"/organizations/acme/settings/my-app-page",
			"/organizations",
			"/settings",
		]) {
			mocks.pathname = pathname;
			expect(
				await redirectOf(() => authServer.requireOrgSettingsGate()),
				pathname,
			).toBeNull();
		}
	});

	it("answers 404 to a non-member", async () => {
		mocks.getOrganizationMemberRole.mockResolvedValue(null);
		mocks.isOrganizationMember.mockResolvedValue(false);
		mocks.pathname = "/organizations/acme/settings/general";
		expect(await outcome(() => authServer.requireOrgSettingsGate())).toBe(
			"404",
		);
	});
});

describe("isPasswordResetTokenValid", () => {
	/** Better Auth's GET /reset-password/:token answer (a redirect). */
	const redirectTo = (location: string) =>
		new Response(null, { status: 302, headers: { location } });

	beforeEach(() => {
		mocks.requestPasswordResetCallback.mockReset();
	});

	it("accepts a token Better Auth passes on", async () => {
		mocks.requestPasswordResetCallback.mockResolvedValue(
			redirectTo("http://localhost:3000/auth/reset-password?token=t-1"),
		);
		expect(await authServer.isPasswordResetTokenValid("t-1")).toBe(true);
		expect(mocks.requestPasswordResetCallback).toHaveBeenCalledWith(
			expect.objectContaining({ params: { token: "t-1" }, asResponse: true }),
		);
	});

	it("rejects a token Better Auth answers with INVALID_TOKEN", async () => {
		mocks.requestPasswordResetCallback.mockResolvedValue(
			redirectTo(
				"http://localhost:3000/auth/reset-password?error=INVALID_TOKEN",
			),
		);
		expect(await authServer.isPasswordResetTokenValid("bogus")).toBe(false);
	});

	it("rejects when the check itself fails", async () => {
		mocks.requestPasswordResetCallback.mockRejectedValue(new Error("db down"));
		expect(await authServer.isPasswordResetTokenValid("t-1")).toBe(false);
	});
});
