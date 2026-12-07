import { config } from "@fuutu/config";
import { APP_VERSION } from "@fuutu/config/app-version";
import type { AnyMcpPrompt, AnyMcpTool, McpEndpointOptions } from "@fuutu/mcp";
import { apiConfig } from "../config";
import { getMcpChallenge, resolveMcpPrincipal } from "./principal";
import { appInfoTool, whoamiTool } from "./tools";

/**
 * Your MCP server for `/api/mcp`: register `tools` / `prompts`, swap `resolvePrincipal` for your own
 * credential scheme, and use `wrapTool` for quotas or metering. Rate limits are applied in `./index.ts`.
 * Docs: ai/mcp-server
 */
export const mcpServer = {
	name: config.app.name,
	version: APP_VERSION,
	instructions: apiConfig.mcp.instructions,
	challenge: getMcpChallenge(),
	tools: [appInfoTool, whoamiTool] satisfies AnyMcpTool[],
	prompts: [] satisfies AnyMcpPrompt[],
	resolvePrincipal: resolveMcpPrincipal,
	wrapTool: undefined,
} satisfies Omit<McpEndpointOptions, "auth" | "onError">;
