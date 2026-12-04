import { audit } from "@fuutu/logs";
import type { McpEndpointOptions, McpToolCall } from "@fuutu/mcp";

type WrapTool = NonNullable<McpEndpointOptions["wrapTool"]>;

/**
 * `wrapTool` that records `mcp.tool.called` around the app's own wrapper
 * (`mcpServer.wrapTool`): every call of a tool not annotated
 * `readOnlyHint: true`, and every failed call. The credential is the actor
 * (`actorType` `api_key` / `mcp_token`), its organization the log.
 */
export function auditToolCalls(appWrap?: WrapTool): WrapTool {
	return async (call, next) => {
		const run = () => (appWrap ? appWrap(call, next) : next());
		const readOnly = call.tool.annotations?.readOnlyHint === true;
		try {
			const result = await run();
			if (!readOnly) await recordToolCall(call, "success");
			return result;
		} catch (error) {
			await recordToolCall(call, "failure");
			throw error;
		}
	};
}

async function recordToolCall(
	{ tool, principal }: McpToolCall,
	outcome: "success" | "failure",
): Promise<void> {
	const user = principal.kind === "user" ? principal : null;
	await audit
		.record("mcp.tool.called", {
			userId: user?.userId ?? null,
			organizationId: user?.organizationId ?? null,
			actorType: user
				? user.via === "oauth"
					? "mcp_token"
					: "api_key"
				: "anonymous",
			actorId: user?.credentialId ?? null,
			outcome,
			source: "mcp",
			metadata: { tool: tool.name },
		})
		.catch(() => {
			// Audit must never break a tool call.
		});
}
