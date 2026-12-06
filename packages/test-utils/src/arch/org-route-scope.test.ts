import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "Personal = me, Org = we": org-scoped data comes from the org slug in
 * the URL, never from the session's active org. Org-only features (CRM)
 * have no personal route — `/crm` redirects into an org
 * (`apps/saas/src/lib/org-route.ts`).
 *
 * Regression: `/crm` used to render the CRM of the session's active org.
 * Picking an org in the switcher set it, so after Back the personal `/crm`
 * showed that org's contacts and "New contact" button.
 */

const SAAS = join(import.meta.dirname, "../../../../apps/saas");
const SRC = join(SAAS, "src");
const ORG_ROUTE = join(SRC, "lib/org-route.ts");
const resolveFromApp = createRequire(join(SAAS, "package.json")).resolve;

class RedirectSignal extends Error {
	constructor(readonly to: string) {
		super(`redirect:${to}`);
	}
}
class NotFoundSignal extends Error {}

const mocks = vi.hoisted(() => ({
	requireOnboarded: vi.fn(),
	listMembershipsForUser: vi.fn(),
	organizationsMode: "on" as "off" | "on" | "forced",
	requestHeaders: new Headers(),
}));

type OrgRoute = {
	pickOrgSlugForRedirect: (
		memberships: { id: string; slug: string }[],
		lastUsedOrgId: string | null | undefined,
	) => string | null;
	redirectToOrgRoute: (
		segment: string,
		notice?: {
			error?: string | string[];
			notifications?: string | string[];
		},
	) => Promise<never>;
	forwardedQuery: () => Promise<Record<string, string>>;
	ORG_PICKER_PATH: string;
};
let orgRoute: OrgRoute;

beforeAll(async () => {
	vi.doMock(join(SRC, "lib/auth-server.ts"), () => ({
		requireOnboarded: mocks.requireOnboarded,
	}));
	vi.doMock(resolveFromApp("@fuutu/db"), () => ({
		listMembershipsForUser: mocks.listMembershipsForUser,
	}));
	vi.doMock(resolveFromApp("@fuutu/config"), () => ({
		config: {
			features: {
				get organizationsMode() {
					return mocks.organizationsMode;
				},
			},
		},
	}));
	vi.doMock(resolveFromApp("next/navigation"), () => ({
		redirect: (to: string) => {
			throw new RedirectSignal(to);
		},
		notFound: () => {
			throw new NotFoundSignal();
		},
	}));
	vi.doMock(resolveFromApp("next/headers"), () => ({
		headers: async () => mocks.requestHeaders,
	}));
	orgRoute = (await import(/* @vite-ignore */ ORG_ROUTE)) as OrgRoute;
}, 30_000);

beforeEach(() => {
	mocks.organizationsMode = "on";
	mocks.requireOnboarded.mockReset();
	mocks.listMembershipsForUser.mockReset();
});

const ACME = { id: "org-acme", slug: "acme", name: "Acme", role: "owner" };
const GLOBEX = {
	id: "org-globex",
	slug: "globex",
	name: "Globex",
	role: "member",
};

async function outcome(run: () => Promise<unknown>): Promise<string> {
	try {
		await run();
		return "rendered";
	} catch (err) {
		if (err instanceof RedirectSignal) return err.to;
		if (err instanceof NotFoundSignal) return "404";
		throw err;
	}
}

function signedIn(activeOrganizationId: string | null) {
	mocks.requireOnboarded.mockResolvedValue({
		user: { id: "user-1" },
		session: { id: "sess-1", activeOrganizationId },
	});
}

describe("pickOrgSlugForRedirect", () => {
	it("prefers the last-used org while the user is a member", () => {
		expect(orgRoute.pickOrgSlugForRedirect([ACME, GLOBEX], "org-globex")).toBe(
			"globex",
		);
	});

	it("ignores a last-used org the user left; one org left → that org", () => {
		expect(orgRoute.pickOrgSlugForRedirect([ACME], "org-gone")).toBe("acme");
	});

	it("several orgs and no usable last-used org → null (org picker)", () => {
		expect(orgRoute.pickOrgSlugForRedirect([ACME, GLOBEX], null)).toBeNull();
		expect(
			orgRoute.pickOrgSlugForRedirect([ACME, GLOBEX], "org-gone"),
		).toBeNull();
	});

	it("no org → null", () => {
		expect(orgRoute.pickOrgSlugForRedirect([], "org-acme")).toBeNull();
	});
});

describe("redirectToOrgRoute (personal URL of an org-only feature)", () => {
	it("sends /crm to the last-used org's CRM — the org then comes from the URL", async () => {
		signedIn("org-globex");
		mocks.listMembershipsForUser.mockResolvedValue([ACME, GLOBEX]);
		expect(await outcome(() => orgRoute.redirectToOrgRoute("crm"))).toBe(
			"/organizations/globex/crm",
		);
		expect(mocks.listMembershipsForUser).toHaveBeenCalledWith("user-1");
	});

	it("never renders the feature in the personal context", async () => {
		signedIn(null);
		mocks.listMembershipsForUser.mockResolvedValue([ACME, GLOBEX]);
		expect(await outcome(() => orgRoute.redirectToOrgRoute("crm"))).toBe(
			orgRoute.ORG_PICKER_PATH,
		);
	});

	it("never redirects into an org the user is not a member of", async () => {
		signedIn("org-foreign");
		mocks.listMembershipsForUser.mockResolvedValue([ACME, GLOBEX]);
		expect(await outcome(() => orgRoute.redirectToOrgRoute("crm"))).toBe(
			"/organizations",
		);
	});

	// Forced mode: `/dashboard?error=…` (role guards, a removed member)
	// redirects on into the org — the notice must survive the hop.
	it("forwards the auth notice of the personal URL into the org route", async () => {
		signedIn("org-globex");
		mocks.listMembershipsForUser.mockResolvedValue([ACME, GLOBEX]);
		expect(
			await outcome(() =>
				orgRoute.redirectToOrgRoute("dashboard", { error: "forbidden" }),
			),
		).toBe("/organizations/globex/dashboard?error=forbidden");
	});

	// The forced /dashboard redirects from its layout, which gets no
	// searchParams: the query comes from the proxy's `x-search` header.
	it("forwardedQuery reads only the forwarded params of the request query", async () => {
		mocks.requestHeaders = new Headers({
			"x-search":
				"?error=forbidden&next=%2Fevil&notifications=open&notifications=again",
		});
		expect(await orgRoute.forwardedQuery()).toEqual({
			error: "forbidden",
			notifications: "open",
		});
		mocks.requestHeaders = new Headers();
		expect(await orgRoute.forwardedQuery()).toEqual({});
	});

	it("forwards the notice to the org picker too, encoded", async () => {
		signedIn(null);
		mocks.listMembershipsForUser.mockResolvedValue([ACME, GLOBEX]);
		expect(
			await outcome(() =>
				orgRoute.redirectToOrgRoute("dashboard", {
					error: "org-access-lost&x=1",
				}),
			),
		).toBe("/organizations?error=org-access-lost%26x%3D1");
	});

	// Forced mode: old `/notifications` links land on
	// `/dashboard?notifications=open`, which goes on into the org — the bell
	// must still open there.
	it("forwards the bell's open request into the org route", async () => {
		signedIn("org-globex");
		mocks.listMembershipsForUser.mockResolvedValue([ACME, GLOBEX]);
		expect(
			await outcome(() =>
				orgRoute.redirectToOrgRoute("dashboard", { notifications: "open" }),
			),
		).toBe("/organizations/globex/dashboard?notifications=open");
	});

	it("forwards the notice and the bell's open request together", async () => {
		signedIn("org-globex");
		mocks.listMembershipsForUser.mockResolvedValue([ACME, GLOBEX]);
		expect(
			await outcome(() =>
				orgRoute.redirectToOrgRoute("dashboard", {
					error: "forbidden",
					notifications: "open",
				}),
			),
		).toBe(
			"/organizations/globex/dashboard?error=forbidden&notifications=open",
		);
	});

	it("404s with organizations switched off", async () => {
		mocks.organizationsMode = "off";
		signedIn(null);
		expect(await outcome(() => orgRoute.redirectToOrgRoute("crm"))).toBe("404");
		expect(mocks.listMembershipsForUser).not.toHaveBeenCalled();
	});
});

/** Every .ts/.tsx file under `dir`. */
function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true, recursive: true })
		.filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
		.map((e) => join(e.parentPath, e.name));
}

describe("org scope comes from the URL", () => {
	// The redirect sits in the route's layout, above its loading.tsx
	// (org-redirect-status-guard.test.ts).
	it("the personal /crm route only redirects — it renders no CRM", () => {
		const route = join(SRC, "app/(app)/(org-required)/crm");
		const layout = readFileSync(join(route, "layout.tsx"), "utf8");
		expect(layout).toContain('redirectToOrgRoute("crm")');
		expect(layout).not.toMatch(/\{children\}/);
		expect(readFileSync(join(route, "page.tsx"), "utf8")).not.toMatch(
			/CrmLayout/,
		);
	});

	it("CrmLayout requires the slug and never reads the session's active org", () => {
		const layout = readFileSync(
			join(SRC, "modules/app/crm/components/crm-layout.tsx"),
			"utf8",
		);
		expect(layout).toMatch(
			/export function CrmLayout\(\{ slug \}: \{ slug: string \}\)/,
		);
		expect(layout).not.toMatch(/activeOrganizationId|useActiveOrganization/);
	});

	it("the chat never falls back to the session's active org", () => {
		const layout = readFileSync(
			join(SRC, "modules/app/chat/components/chat-layout.tsx"),
			"utf8",
		);
		// Personal chat = personal scope; org chat waits for the URL's org.
		expect(layout).toMatch(/enabled: scopeReady/);
		expect(layout).not.toMatch(/useSession\(|activeOrganizationId/);
	});

	it("/choose-plan never buys for the active org — org billing redirects into the URL's org", () => {
		const layout = readFileSync(
			join(SRC, "app/(app)/(org-required)/choose-plan/layout.tsx"),
			"utf8",
		);
		expect(layout).toContain('redirectToOrgRoute("settings/billing")');
		const component = readFileSync(
			join(SRC, "modules/app/payments/choose-plan.tsx"),
			"utf8",
		);
		expect(component).not.toMatch(/useActiveOrganization|organizationId/);
	});

	it("no app page or module scopes data by the session's active org", () => {
		// Allowed: server helpers that only use it as "last used org" for a
		// convenience redirect or set it, and the MCP consent screen.
		const allowed = new Set([
			"lib/auth-server.ts",
			"lib/org-route.ts",
			"app/auth/consent/page.tsx",
		]);
		const offenders = sourceFiles(SRC)
			.filter((file) => !allowed.has(relative(SRC, file)))
			.filter((file) =>
				/activeOrganizationId|useActiveOrganization\(/.test(
					// Comments may mention it.
					readFileSync(file, "utf8").replace(/^\s*(\/\/|\*).*$/gm, ""),
				),
			)
			.map((file) => relative(SRC, file));
		expect(offenders).toEqual([]);
	});
});
