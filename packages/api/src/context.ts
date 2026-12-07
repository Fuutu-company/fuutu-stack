import { auth } from "@fuutu/auth";
import { isImpersonationExpired } from "@fuutu/auth/impersonation";
import { endImpersonationIfAccessLost } from "@fuutu/auth/impersonation-access";
import { endExpiredImpersonation } from "@fuutu/auth/impersonation-expiry";
import { API_KEY_PREFIX } from "@fuutu/db";
import type { Context as HonoContext } from "hono";
import { API_SCOPE } from "./api-key-scopes";
import {
	findMissingScopeFeature,
	type MissingScopeFeature,
} from "./modules/api-keys/scope-feature";
import { verifyApiKeyCredential } from "./modules/api-keys/verify-credential";
import { throttlePreAuth } from "./pre-auth-throttle";

export type CreateContextOptions = {
	context: HonoContext;
};

export const API_KEY_HEADER = "x-api-key";

/** An API-key-authenticated request; with `organizationId` the key may act only on that org. */
export type ApiKeyAuth = {
	id: string;
	organizationId: string | null;
	/** Empty = unscoped full credential. */
	scopes?: readonly string[];
};

type SessionResult = Awaited<ReturnType<typeof auth.api.getSession>>;

// Procedures only read `context.session.user`; the nested session is never read for API keys.
const toApiKeySession = (
	user: NonNullable<SessionResult>["user"],
): SessionResult => ({ user }) as SessionResult;

const asSessionUser = (user: unknown): NonNullable<SessionResult>["user"] =>
	user as NonNullable<SessionResult>["user"];

const BEARER_PREFIX = "bearer ";

// `Bearer futu_sk_…` first (same as requireApiKey / MCP), else `x-api-key`; other bearers are not API keys.
const extractApiKey = (headers: Headers): string | null => {
	const authorization = headers.get("authorization");
	if (authorization?.toLowerCase().startsWith(BEARER_PREFIX)) {
		const token = authorization.slice(BEARER_PREFIX.length).trim();
		if (token.startsWith(API_KEY_PREFIX)) return token;
	}
	return headers.get(API_KEY_HEADER);
};

// oRPC/REST needs the `api` scope; unscoped keys are full credentials.
const isAllowedOnApi = (scopes: readonly string[]): boolean =>
	scopes.length === 0 || scopes.includes(API_SCOPE);

export async function createContext({ context }: CreateContextOptions) {
	const headers = context.req.raw.headers as Headers;
	let session = await auth.api.getSession({ headers });
	// Impersonation ends after `impersonationMinutes` even though Better Auth still holds the session.
	if (session && isImpersonationExpired(session.session)) {
		await endExpiredImpersonation(session.session);
		session = null;
	}
	if (session && (await endImpersonationIfAccessLost(session.session))) {
		session = null;
	}
	let apiKey: ApiKeyAuth | null = null;
	let apiKeyUpgradeRequired: MissingScopeFeature | null = null;
	let preAuthRateLimited: PreAuthRateLimited | null = null;

	if (!session) {
		const rawKey = extractApiKey(headers);
		// A key costs a DB lookup before the oRPC rate limit runs, so failed checks are throttled per IP.
		const attempt = rawKey ? await throttlePreAuth(headers, "orpc") : null;
		if (attempt?.limited) {
			preAuthRateLimited = {
				retryAfter: Number(attempt.limited.headers.get("retry-after") ?? "1"),
			};
		} else if (rawKey && attempt) {
			// Owner ban, membership and admin-scope role are re-checked on every request.
			const verified = await attempt.verify(() =>
				verifyApiKeyCredential(rawKey),
			);
			if (verified && isAllowedOnApi(verified.apiKey.scopes)) {
				// Same `api` feature gate as requireApiKey; publicProcedure answers 402.
				apiKeyUpgradeRequired = await findMissingScopeFeature(
					verified.apiKey.organizationId,
					API_SCOPE,
				);
				if (!apiKeyUpgradeRequired) {
					session = toApiKeySession(asSessionUser(verified.user));
					apiKey = {
						id: verified.apiKey.id,
						organizationId: verified.apiKey.organizationId,
						scopes: verified.apiKey.scopes,
					};
				}
			}
		}
	}
	return {
		session,
		headers,
		apiKey,
		apiKeyUpgradeRequired,
		preAuthRateLimited,
	};
}

/** Set when a presented key came from an IP over its failed-check budget. */
export type PreAuthRateLimited = { retryAfter: number };

export type Context = {
	session: Awaited<ReturnType<typeof auth.api.getSession>>;
	headers: Headers;
	apiKey: ApiKeyAuth | null;
	/** Set when a presented API key is valid but its `api` scope is plan-gated. */
	apiKeyUpgradeRequired?: MissingScopeFeature | null;
	preAuthRateLimited?: PreAuthRateLimited | null;
	/** Response headers from oRPC's `ResponseHeadersPlugin`; absent under `call()`. */
	resHeaders?: Headers;
};
