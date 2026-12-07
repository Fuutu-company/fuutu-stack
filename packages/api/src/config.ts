import { env } from "@fuutu/env/saas";
import { API_KEY_ADMIN_SCOPES, API_KEY_SCOPES } from "./api-key-scopes";

// Failed credential checks per trusted client IP and minute; needs `TRUST_PROXY_HEADERS`.
const PRE_AUTH_FAILURES = { maxRequests: 60, windowMs: 60 * 1000 };

/**
 * API configuration: body limit, rate limits, API-key scopes and the MCP server.
 * Docs: api/rate-limiting
 */
export const apiConfig = {
	/** Largest request body for `/api` and `/api/auth` (413 before auth); raise it for bigger inputs. */
	maxBodyBytes: 1024 * 1024,
	rateLimit: {
		enabled: !env.FUUTU_DISABLE_RATE_LIMIT,
		// Set only behind a trusted reverse proxy; otherwise X-Forwarded-For is spoofable and
		// anonymous traffic shares one bucket. `=== true`: a raw string never turns trust on.
		trustProxyHeaders: env.TRUST_PROXY_HEADERS === true,
		// CDN client-IP header (e.g. cf-connecting-ip), read only with trustProxyHeaders.
		// Unset: the right-most X-Forwarded-For entry.
		clientIpHeader: env.TRUSTED_CLIENT_IP_HEADER as string | undefined,
		defaults: {
			maxRequests: 100,
			windowMs: 60 * 1000,
		},
		preAuth: PRE_AUTH_FAILURES,
		endpoints: {
			aiChat: {
				maxRequests: 20,
				windowMs: 60 * 1000,
			},
			userUpdate: {
				maxRequests: 30,
				windowMs: 60 * 1000,
			},
			notificationMutation: {
				maxRequests: 60,
				windowMs: 60 * 1000,
			},
			organizationMutation: {
				maxRequests: 30,
				windowMs: 60 * 1000,
			},
			organizationMember: {
				maxRequests: 30,
				windowMs: 60 * 1000,
			},
			crmContact: {
				maxRequests: 60,
				windowMs: 60 * 1000,
			},
			webhookMutation: {
				maxRequests: 30,
				windowMs: 60 * 1000,
			},
			storageMutation: {
				maxRequests: 60,
				windowMs: 60 * 1000,
			},
			chatConversation: {
				maxRequests: 60,
				windowMs: 60 * 1000,
			},
			apiKeyMutation: {
				maxRequests: 30,
				windowMs: 60 * 1000,
			},
			paymentsMutation: {
				maxRequests: 30,
				windowMs: 60 * 1000,
			},
			auditRead: {
				maxRequests: 60,
				windowMs: 60 * 1000,
			},
			// Strict: each CSV export reads up to 10,000 rows.
			auditExport: {
				maxRequests: 5,
				windowMs: 60 * 1000,
			},
			// Each query costs a DB scan.
			search: {
				maxRequests: 60,
				windowMs: 60 * 1000,
			},
			adminRead: {
				maxRequests: 120,
				windowMs: 60 * 1000,
			},
			adminMutation: {
				maxRequests: 30,
				windowMs: 60 * 1000,
			},
			apiDocs: {
				maxRequests: 60,
				windowMs: 60 * 1000,
			},
		},
	},
	/** API-key scope vocabulary; edit it in `./api-key-scopes.ts`. Docs: api/api-keys */
	apiKeyScopes: API_KEY_SCOPES,
	/** Scopes only system admins may grant; edit in `./api-key-scopes.ts`. */
	apiKeyAdminScopes: API_KEY_ADMIN_SCOPES,
	/**
	 * Scope → FEATURE_CATALOG feature id (e.g. `{ versioning: "api_webhooks" }`); a key whose
	 * org lacks the feature gets 402. Empty = no feature gates.
	 */
	apiKeyScopeFeatures: {} as Record<string, string>,
	/**
	 * Opt-in, checked only when a key is created: scope → FEATURE_CATALOG feature id. An org without
	 * the feature cannot create a key with that scope, nor an unscoped key; keys that exist keep
	 * working (use `apiKeyScopeFeatures` to gate use). Empty = off. Docs: api/api-keys
	 */
	apiKeyCreateScopeFeatures: {} as Record<string, string>,
	/** Longest lifetime of a new API key in days; `undefined` = no maximum. */
	apiKeyMaxLifetimeDays: undefined as number | undefined,
	/**
	 * MCP server at `/api/mcp` (tools in `src/mcp/`). `auth: "optional"` shows anonymous callers
	 * public tools only; hosted clients start OAuth only after a 401, so they need `"required"`.
	 * Docs: ai/mcp-server
	 */
	mcp: {
		enabled: true,
		auth: "optional" as "optional" | "required",
		/** Always-loaded guidance for connected agents (keep < 4 KB). */
		instructions: undefined as string | undefined,
		/** Per client IP (anonymous) or per credential; `preAuth` counts failed credential checks. */
		rateLimit: {
			anonymous: { maxRequests: 30, windowMs: 60 * 1000 },
			authenticated: { maxRequests: 300, windowMs: 60 * 1000 },
			preAuth: PRE_AUTH_FAILURES,
		},
	},
} as const;

export type ApiConfig = typeof apiConfig;
