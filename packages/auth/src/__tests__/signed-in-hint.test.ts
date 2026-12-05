import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { authConfig } from "../config";
import {
	resolveSignedInHintDomain,
	sessionCookieChange,
	signedInHintWarnings,
} from "../plugins/signed-in-hint";

// Loads the full module inside a hook or test: slow on a busy machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The signed-in hint cookie (`<prefix>.signed_in=1`, readable by the
 * marketing site) follows the session cookie: set on sign-up / sign-in,
 * cleared on sign-out and when the session is gone. Real `auth` instance on
 * an in-memory database, with a port-slot cookie prefix.
 */

vi.mock("@fuutu/env/saas", () => ({
	env: {
		BETTER_AUTH_URL: "http://localhost:3000",
		BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-12",
		CORS_ORIGIN: "http://localhost:3000",
		NODE_ENV: "test",
		NEXT_PUBLIC_SAAS_URL: undefined,
		FUUTU_DISABLE_RATE_LIMIT: true,
		FUUTU_AUTH_COOKIE_PREFIX: "better-auth-s2",
	},
}));

type Row = Record<string, unknown>;
const store = vi.hoisted(() => ({}) as Record<string, Row[]>);

vi.mock("better-auth/adapters/prisma", async () => {
	const { memoryAdapter: memory } = await import("better-auth/adapters/memory");
	return { prismaAdapter: () => memory(store) };
});

vi.mock("@fuutu/db", () => ({
	getUserByEmail: vi.fn(async () => null),
	getUserById: vi.fn(async () => null),
	prismaAuditSink: vi.fn(),
	revokeOAuthTokensForUser: vi.fn(),
	revokeApiKeysForUser: vi.fn(),
	claimUserCreatedEvent: vi.fn(),
	resetUserCreatedEvent: vi.fn(),
	countOrganizationMembers: vi.fn(),
	findPendingInvitation: vi.fn(),
	findPendingInvitationById: vi.fn(),
}));
vi.mock("@fuutu/db/internal/client", () => ({ db: {} }));
vi.mock("@fuutu/payments", () => ({ createCustomerForUser: vi.fn() }));
vi.mock("../lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../hooks/audit", async (importOriginal) => ({
	...(await importOriginal<typeof import("../hooks/audit")>()),
	logSignUp: vi.fn(),
	logSessionCreated: vi.fn(),
}));

const MODELS = [
	"user",
	"session",
	"account",
	"verification",
	"twoFactor",
	"passkey",
	"organization",
	"member",
	"invitation",
	"rateLimit",
	"jwks",
	"oauthResource",
	"oauthClient",
	"oauthAccessToken",
	"oauthRefreshToken",
	"oauthConsent",
];

const ORIGIN = "http://localhost:3000";
const HINT = "better-auth-s2.signed_in";
const SESSION = "better-auth-s2.session_token";
const EMAIL = "hint@fuutu.dev";
const PASSWORD = "Str0ng-Passw0rd!";
const THIRTY_DAYS = 60 * 60 * 24 * 30;

let auth: typeof import("../index")["auth"];

beforeAll(async () => {
	({ auth } = await import("../index"));
}, 30_000);

beforeEach(() => {
	for (const model of MODELS) store[model] = [];
});

function post(path: string, body: unknown, cookie = ""): Promise<Response> {
	return auth.handler(
		new Request(`${ORIGIN}/api/auth${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: ORIGIN,
				...(cookie ? { cookie } : {}),
			},
			body: JSON.stringify(body),
		}),
	);
}

function get(path: string, cookie: string): Promise<Response> {
	return auth.handler(
		new Request(`${ORIGIN}/api/auth${path}`, {
			headers: { origin: ORIGIN, cookie },
		}),
	);
}

/** The Set-Cookie entry for `name` (last one wins, like the browser). */
function setCookie(res: Response, name: string): string | undefined {
	return res.headers
		.getSetCookie()
		.filter((c) => c.startsWith(`${name}=`))
		.at(-1);
}

function cookieHeader(res: Response): string {
	return res.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");
}

async function signUp(): Promise<Response> {
	const res = await post("/sign-up/email", {
		email: EMAIL,
		password: PASSWORD,
		name: "Hint",
	});
	expect(res.status).toBe(200);
	return res;
}

describe("signed-in hint cookie", () => {
	it("is set on sign-up, readable by client JS and lives as long as the session", async () => {
		const res = await signUp();
		const hint = setCookie(res, HINT);
		expect(hint).toBeDefined();
		expect(hint).toMatch(new RegExp(`^${HINT}=1;`));
		expect(hint).toMatch(/Max-Age=2592000/);
		expect(hint).toMatch(/Path=\//);
		expect(hint).toMatch(/SameSite=Lax/i);
		expect(hint).not.toMatch(/HttpOnly/i);
		// Host-only: no shared parent domain between the app URLs.
		expect(hint).not.toMatch(/Domain=/i);
		// No token or user data in it.
		expect(hint).not.toContain(EMAIL);
		// The real session cookie stays httpOnly.
		expect(setCookie(res, SESSION)).toMatch(/HttpOnly/i);
	});

	it("is set on sign-in and cleared on sign-out", async () => {
		await signUp();
		const signIn = await post("/sign-in/email", {
			email: EMAIL,
			password: PASSWORD,
		});
		expect(signIn.status).toBe(200);
		expect(setCookie(signIn, HINT)).toMatch(
			new RegExp(`^${HINT}=1;.*Max-Age=${THIRTY_DAYS}`),
		);

		const signOut = await post("/sign-out", {}, cookieHeader(signIn));
		expect(signOut.status).toBe(200);
		expect(setCookie(signOut, HINT)).toMatch(
			new RegExp(`^${HINT}=;.*Max-Age=0`),
		);
	});

	it("is cleared when the session is gone (expired or revoked)", async () => {
		const res = await signUp();
		// Without the 1-minute cookie cache (`session_data`), as once it lapsed.
		const cookies = cookieHeader(res)
			.split("; ")
			.filter((c) => !c.startsWith("better-auth-s2.session_data="))
			.join("; ");
		store.session = [];

		const session = await get("/get-session", cookies);
		expect(setCookie(session, HINT)).toMatch(
			new RegExp(`^${HINT}=;.*Max-Age=0`),
		);
	});

	it("is backfilled by get-session for a session that predates it", async () => {
		const res = await signUp();
		const withoutHint = res.headers
			.getSetCookie()
			.map((c) => c.split(";")[0])
			.filter((c) => !c?.startsWith(`${HINT}=`))
			.join("; ");

		const session = await get("/get-session", withoutHint);
		expect(session.status).toBe(200);
		expect(setCookie(session, HINT)).toMatch(new RegExp(`^${HINT}=1;`));

		// Already present → no new Set-Cookie on every request.
		const again = await get("/get-session", cookieHeader(res));
		expect(setCookie(again, HINT)).toBeUndefined();
	});
});

describe("signed-in hint cookie, remember me off", () => {
	it("is a browser-session cookie on sign-in and on the get-session backfill", async () => {
		await signUp();
		const signIn = await post("/sign-in/email", {
			email: EMAIL,
			password: PASSWORD,
			rememberMe: false,
		});
		expect(signIn.status).toBe(200);
		const hint = setCookie(signIn, HINT);
		expect(hint).toMatch(new RegExp(`^${HINT}=1;`));
		expect(hint).not.toMatch(/Max-Age|Expires/i);

		const withoutHint = signIn.headers
			.getSetCookie()
			.map((c) => c.split(";")[0])
			.filter((c) => !c?.startsWith(`${HINT}=`))
			.join("; ");
		const session = await get("/get-session", withoutHint);
		expect(session.status).toBe(200);
		const backfill = setCookie(session, HINT);
		expect(backfill).toMatch(new RegExp(`^${HINT}=1;`));
		expect(backfill).not.toMatch(/Max-Age|Expires/i);
	});
});

describe("sessionCookieChange", () => {
	const name = "__Secure-better-auth.session_token";

	it("reads a set session cookie with its max-age", () => {
		expect(
			sessionCookieChange(
				[`${name}=abc.sig; Max-Age=3600; Path=/; HttpOnly; Secure`],
				name,
			),
		).toEqual({ signedIn: true, maxAge: 3600 });
		// rememberMe: false → browser-session cookie.
		expect(
			sessionCookieChange([`${name}=abc.sig; Path=/; HttpOnly`], name),
		).toEqual({ signedIn: true, maxAge: undefined });
	});

	it("reads a cleared session cookie", () => {
		expect(sessionCookieChange([`${name}=; Max-Age=0; Path=/`], name)).toEqual({
			signedIn: false,
		});
	});

	it("ignores other cookies and lookalike names", () => {
		expect(sessionCookieChange([], name)).toBeNull();
		expect(
			sessionCookieChange(["better-auth.session_token=abc; Max-Age=1"], name),
		).toBeNull();
		expect(
			sessionCookieChange(
				[`x${name}=abc; Max-Age=1`, `${name.replace("token", "data")}=x`],
				name,
			),
		).toBeNull();
	});

	it("uses the last entry when a response clears and sets again", () => {
		expect(
			sessionCookieChange(
				[`${name}=; Max-Age=0`, `${name}=new; Max-Age=60`],
				name,
			),
		).toEqual({ signedIn: true, maxAge: 60 });
	});
});

describe("resolveSignedInHintDomain", () => {
	it("derives the shared parent domain from the app URLs", () => {
		expect(
			resolveSignedInHintDomain(
				"auto",
				"https://app.example.com",
				"https://example.com",
			),
		).toBe("example.com");
	});

	it("stays host-only for localhost and unrelated domains", () => {
		expect(
			resolveSignedInHintDomain(
				"auto",
				"http://localhost:3100",
				"http://localhost:3101",
			),
		).toBeUndefined();
		expect(
			resolveSignedInHintDomain(
				"auto",
				"https://app.example.com",
				"https://example.org",
			),
		).toBeUndefined();
	});

	it("honours an explicit setting", () => {
		expect(
			resolveSignedInHintDomain(
				"host-only",
				"https://app.example.com",
				"https://example.com",
			),
		).toBeUndefined();
		expect(
			resolveSignedInHintDomain(
				".example.com",
				"https://app.example.com",
				undefined,
			),
		).toBe("example.com");
	});
});

// Review D3: sharing the hint across subdomains is opt-in, and a cookie
// prefix the marketing site does not know is said at boot.
describe("signed-in hint defaults", () => {
	it("is host-only unless the app opts into sharing", () => {
		expect(authConfig.signedInHint.cookieDomain).toBe("host-only");
		expect(
			resolveSignedInHintDomain(
				authConfig.signedInHint.cookieDomain,
				"https://app.example.com",
				"https://example.com",
			),
		).toBeUndefined();
	});

	it("warns when the marketing site reads another cookie prefix", () => {
		expect(
			signedInHintWarnings({
				enabled: true,
				authCookiePrefix: "acme",
				publicCookiePrefix: undefined,
			}),
		).toEqual([expect.stringMatching(/NEXT_PUBLIC_AUTH_COOKIE_PREFIX/)]);
		expect(
			signedInHintWarnings({
				enabled: true,
				authCookiePrefix: "better-auth-s2",
				publicCookiePrefix: "better-auth-s2",
			}),
		).toEqual([]);
		// Both unset: Better Auth's default on both sides.
		expect(
			signedInHintWarnings({
				enabled: true,
				authCookiePrefix: undefined,
				publicCookiePrefix: undefined,
			}),
		).toEqual([]);
		// The hint is off: nothing to read, nothing to warn about.
		expect(
			signedInHintWarnings({
				enabled: false,
				authCookiePrefix: "acme",
				publicCookiePrefix: undefined,
			}),
		).toEqual([]);
	});
});
