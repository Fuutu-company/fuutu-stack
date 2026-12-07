/**
 * API-key scopes. Add yours here (plus an `apiKeys.scopes.<scope>` label in every locale) and guard
 * its surface with `requireApiKey(headers, "<scope>")`. Pure module: client components import it.
 * Docs: api/api-keys
 */
export const API_KEY_SCOPES = [
	"mcp",
	"versioning",
	"api",
	"audit:read",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

/** Scopes only a system admin may grant; such a key stops working once its owner is no longer one. */
export const API_KEY_ADMIN_SCOPES: readonly ApiKeyScope[] = [];

/** Scopes pre-checked in the create dialog. */
export const API_KEY_DEFAULT_SCOPES: readonly ApiKeyScope[] = ["api"];

export const API_SCOPE: ApiKeyScope = "api";

/** Needed on top of `api` to read an org's audit log; never implied, not even by an unscoped key. */
export const AUDIT_READ_SCOPE: ApiKeyScope = "audit:read";
