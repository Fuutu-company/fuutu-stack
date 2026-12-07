import { audit } from "@fuutu/logs";
import type { McpEndpointOptions, McpToolCall } from "@fuutu/mcp";

type WrapTool = NonNullable<McpEndpointOptions["wrapTool"]>;

/** Records `mcp.tool.called` for every non-read-only or failed call, around the app's own `wrapTool`. */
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
			details: { tool: tool.name },
		})
		.catch(() => {
			// Audit must never break a tool call.
		});
}
