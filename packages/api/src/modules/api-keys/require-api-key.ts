import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { API_KEY_HEADER } from "../../context";
import { findMissingScopeFeature } from "./scope-feature";
import { verifyApiKeyCredential } from "./verify-credential";

const jsonResponse = (status: number, body: Record<string, unknown>) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

const httpError = (
	status: ContentfulStatusCode,
	body: Record<string, unknown>,
) => new HTTPException(status, { res: jsonResponse(status, body) });

const BEARER_PREFIX = "bearer ";

// `Authorization: Bearer <key>` wins over `x-api-key`.
const extractApiKey = (headers: Headers): string | null => {
	const authorization = headers.get("authorization");
	if (authorization?.toLowerCase().startsWith(BEARER_PREFIX)) {
		const token = authorization.slice(BEARER_PREFIX.length).trim();
		if (token) return token;
	}
	return headers.get(API_KEY_HEADER);
};

/**
 * Guard for routes outside oRPC: an org API key carrying `scope`, plus its feature gate.
 * Throws 401 or 402. Each call costs a DB lookup, so run it through `throttlePreAuth`.
 * Docs: api/api-keys
 */
export const requireApiKey = async (
	headers: Headers,
	scope: string,
): Promise<{ orgId: string; keyId: string }> => {
	const rawKey = extractApiKey(headers);
	if (!rawKey) {
		throw httpError(401, { error: "missing_api_key" });
	}

	const verified = await verifyApiKeyCredential(rawKey);
	const apiKey = verified?.apiKey;
	if (!apiKey?.organizationId) {
		throw httpError(401, { error: "invalid_api_key" });
	}
	if (!apiKey.scopes.includes(scope)) {
		throw httpError(401, { error: "invalid_api_key" });
	}

	const missing = await findMissingScopeFeature(apiKey.organizationId, scope);
	if (missing) {
		throw httpError(402, { error: "upgrade_required", ...missing });
	}

	return { orgId: apiKey.organizationId, keyId: apiKey.id };
};
