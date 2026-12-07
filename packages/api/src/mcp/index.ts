import { createLogger } from "@fuutu/logs";
import {
	createMcpEndpoint,
	extractBearerToken,
	type McpPrincipal,
} from "@fuutu/mcp";
import { defaultRateLimitStore } from "@fuutu/utils/rate-limit";
import { apiConfig } from "../config";
import { API_KEY_HEADER } from "../context";
import { throttlePreAuth } from "../pre-auth-throttle";
import { auditToolCalls } from "./audit";
import { checkMcpRateLimit } from "./rate-limit";
import { mcpServer } from "./server";

const log = createLogger({ scope: "mcp" });

/** Defined in `./server.ts`. */
export const mcpTools = mcpServer.tools;
export const mcpPrompts = mcpServer.prompts;

async function resolveRateLimited(
	request: Request,
): Promise<McpPrincipal | Response> {
	// Rejected credentials are counted per client IP before any lookup, so token floods get 429.
	const attempt = extractBearerToken(request.headers, API_KEY_HEADER)
		? await throttlePreAuth(
				request.headers,
				"mcp",
				apiConfig.mcp.rateLimit.preAuth,
			)
		: null;
	if (attempt?.limited) return attempt.limited;
	const principal = await mcpServer.resolvePrincipal(request);
	if (principal instanceof Response) {
		if (principal.status === 401) await attempt?.recordFailure();
		return principal;
	}
	if (apiConfig.rateLimit.enabled) {
		const limited = await checkMcpRateLimit(
			principal,
			request.headers,
			apiConfig.mcp.rateLimit,
			defaultRateLimitStore,
		);
		if (limited) return limited;
	}
	return principal;
}

export const handleMcpRequest = createMcpEndpoint({
	...mcpServer,
	auth: apiConfig.mcp.auth,
	resolvePrincipal: resolveRateLimited,
	wrapTool: auditToolCalls(mcpServer.wrapTool),
	onError: (error, meta) => log.error("mcp handler error", { error, ...meta }),
});
