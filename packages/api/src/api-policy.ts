import {
	appProcedurePolicyExceptions,
	appRoutePolicies,
	appSensitiveProcedurePrefixes,
	appSystemAdminProcedurePrefixes,
} from "./app-api-policy";
import { apiConfig } from "./config";

/**
 * The API's security policy as data, checked by the router-policy and route-registry tests.
 * Add your app's entries in `./app-api-policy.ts`.
 */

/** A guard a procedure may lack, with the reason it does. */
export type ProcedureGuard =
	| "rateLimit"
	| "denyImpersonation"
	| "sessionOnly"
	| "systemAdmin"
	/** Own audit event, required under a sensitive prefix. */
	| "audit";

/** Procedure path → the guards it deliberately lacks, each with its reason. */
export type ProcedurePolicyExceptions = Readonly<
	Record<string, Partial<Record<ProcedureGuard, string>>>
>;

export type RouteAuth =
	| "public"
	| "better-auth"
	| "signature"
	| "shared-secret"
	| "api-key"
	| "session";

/** One Hono route on `/api` (mounted before the oRPC dispatch). */
export type RoutePolicy = {
	/** Path as Hono registers it, base path included. */
	path: string;
	/** `ALL` for `app.all`. */
	methods: readonly string[];
	auth: RouteAuth;
	/** Why that is enough for what the route does. */
	reason: string;
	/** `bodyLimit` maximum in bytes, or why the route needs none. */
	bodyLimit: number | { none: string };
	/** Where requests are rate-limited, or why they need no limit. */
	rateLimit: string;
	/** Covered by a saas proxy public prefix (`proxy-public.ts`). */
	proxyPublic: boolean;
};

// Money, credentials and org structure: mutations reject impersonation and API keys and record their own event.
const KIT_SENSITIVE_PROCEDURE_PREFIXES: readonly string[] = [
	"payments.",
	"credits.",
	"apiKeys.",
	"organizations.",
	// A webhook keeps receiving org events after the key that created it is revoked.
	"webhooks.",
	"admin.",
];

// Every procedure here, reads included, is built on `systemAdminProcedure`.
const KIT_SYSTEM_ADMIN_PROCEDURE_PREFIXES: readonly string[] = ["admin."];

const KIT_PROCEDURE_POLICY_EXCEPTIONS: ProcedurePolicyExceptions = {
	"organizations.create": {
		denyImpersonation:
			"creates a new organization of the user's own and changes nothing that exists (Better Auth /organization/create is allowed too)",
	},
	"admin.impersonation.stop": {
		denyImpersonation:
			"runs inside the impersonation session it ends — the signed-in user is the target",
		sessionOnly:
			"checked in the handler (API keys cannot stop an impersonation) before Better Auth is called",
		systemAdmin:
			"called by the impersonation session — the signed-in user is the target, not an admin",
	},
};

const ONE_KB = 1024;

const KIT_ROUTE_POLICIES: readonly RoutePolicy[] = [
	{
		path: "/api/auth/**",
		methods: ["GET", "POST"],
		auth: "better-auth",
		reason:
			"Better Auth's own endpoints (sign-in, sign-up, OAuth callbacks) — each checks its own credentials",
		bodyLimit: apiConfig.maxBodyBytes,
		rateLimit: "Better Auth rateLimit (authConfig)",
		proxyPublic: true,
	},
	{
		path: "/api/health",
		methods: ["GET"],
		auth: "public",
		reason: "liveness probe — a constant answer, no data",
		bodyLimit: { none: "GET, no body is read" },
		rateLimit: "none — constant response, no lookup",
		proxyPublic: true,
	},
	{
		path: "/api/version",
		methods: ["GET"],
		auth: "public",
		reason:
			"kit/app name, version and license mode (LICENSE.md §6(5) reporting surface) — cached values, no user data",
		bodyLimit: { none: "GET, no body is read" },
		rateLimit: "none — in-memory values, no lookup",
		proxyPublic: true,
	},
	{
		path: "/api/webhooks/payments",
		methods: ["ALL"],
		auth: "signature",
		reason:
			"payment provider events — HMAC signature over the raw body verified in handlePaymentsWebhook",
		bodyLimit: 256 * ONE_KB,
		rateLimit:
			"none — the signature is checked before any lookup; providers retry on 429",
		proxyPublic: true,
	},
	{
		path: "/api/mcp",
		methods: ["ALL"],
		auth: "api-key",
		reason:
			"MCP server — org API key with the `mcp` scope or an OAuth access token (resolveMcpPrincipal); anonymous callers reach only `public` tools",
		bodyLimit: ONE_KB * ONE_KB,
		rateLimit: "per principal and pre-auth throttle (src/mcp)",
		proxyPublic: true,
	},
	{
		path: "/api/cron",
		methods: ["GET", "POST"],
		auth: "shared-secret",
		reason:
			"cron trigger — `Authorization: Bearer <CRON_SECRET>` (timing-safe); 501 when the secret is unset",
		bodyLimit: { none: "no body is read" },
		rateLimit:
			"none — the bearer is compared before anything runs; jobs are idempotent per schedule",
		proxyPublic: true,
	},
	{
		path: "/api/docs",
		methods: ["GET"],
		auth: "public",
		reason:
			"OpenAPI reference UI — public by design; procedures keep their own auth",
		bodyLimit: { none: "GET, no body is read" },
		rateLimit: "per client IP (apiConfig.rateLimit.endpoints.apiDocs)",
		proxyPublic: true,
	},
	{
		path: "/api/spec.json",
		methods: ["GET"],
		auth: "public",
		reason: "OpenAPI spec — public by design; built once per process",
		bodyLimit: { none: "GET, no body is read" },
		rateLimit: "per client IP (apiConfig.rateLimit.endpoints.apiDocs)",
		proxyPublic: true,
	},
];

export const SENSITIVE_PROCEDURE_PREFIXES: readonly string[] = [
	...KIT_SENSITIVE_PROCEDURE_PREFIXES,
	...appSensitiveProcedurePrefixes,
];

export const SYSTEM_ADMIN_PROCEDURE_PREFIXES: readonly string[] = [
	...KIT_SYSTEM_ADMIN_PROCEDURE_PREFIXES,
	...appSystemAdminProcedurePrefixes,
];

export const PROCEDURE_POLICY_EXCEPTIONS: ProcedurePolicyExceptions = {
	...KIT_PROCEDURE_POLICY_EXCEPTIONS,
	...appProcedurePolicyExceptions,
};

export const ROUTE_POLICIES: readonly RoutePolicy[] = [
	...KIT_ROUTE_POLICIES,
	...appRoutePolicies,
];
