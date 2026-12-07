import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { verifyBearerToken } from "better-auth/oauth2";
import { authConfig } from "./config";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Resources must be https (RFC 9728); plain http only on loopback for local development. */
export function canServeMcpOAuth(baseUrl: string): boolean {
	const url = new URL(baseUrl);
	return url.protocol === "https:" || LOOPBACK_HOSTS.has(url.hostname);
}

/** Access-token claim with the organization the user consented for. */
export const MCP_ORG_CLAIM = "org_id";

/** The issuer is the app origin, so `/.well-known/oauth-authorization-server` sits at the RFC 8414 root location. */
export function getMcpOAuthUrls(baseUrl: string) {
	const origin = new URL(baseUrl).origin;
	return {
		issuer: origin,
		resource: `${origin}/api/mcp`,
		jwksUrl: `${origin}/api/auth/jwks`,
		protectedResourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource/api/mcp`,
	};
}

// `SKIP_ENV_VALIDATION` image builds load this without the env.
const baseUrl: string | undefined = env.BETTER_AUTH_URL;

const urls = getMcpOAuthUrls(baseUrl ?? "http://localhost");

const active =
	authConfig.mcpOAuth.enabled &&
	baseUrl !== undefined &&
	canServeMcpOAuth(baseUrl);

if (authConfig.mcpOAuth.enabled && baseUrl !== undefined && !active) {
	// Don't take the app down: MCP keeps working with API keys, OAuth stays off until https.
	createLogger({ scope: "auth" }).warn(
		"MCP OAuth disabled: BETTER_AUTH_URL must be https (or loopback) — API keys still work",
		{ betterAuthUrl: env.BETTER_AUTH_URL },
	);
}

export const mcpOAuth = {
	...urls,
	active,
	/** RFC 9728 `WWW-Authenticate` value; MCP clients start OAuth from it. */
	challenge: `Bearer resource_metadata="${urls.protectedResourceMetadataUrl}"`,
};

export type McpAccessTokenClaims = Awaited<
	ReturnType<typeof verifyBearerToken>
>;

/** Same checks as `requireMcpAuth` (signature, issuer, audience, expiry, `azp`). Throws when invalid. */
export function verifyMcpAccessToken(
	token: string,
): Promise<McpAccessTokenClaims> {
	return verifyBearerToken(token, {
		verifyOptions: {
			issuer: mcpOAuth.issuer,
			audience: mcpOAuth.resource,
			requiredClaims: ["azp"],
		},
		jwksUrl: mcpOAuth.jwksUrl,
	});
}
