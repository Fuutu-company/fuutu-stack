import {
	type AuthInfo,
	createMcpHandler,
	McpServer,
} from "@modelcontextprotocol/server";
import { canAccess } from "./define";
import { McpToolError } from "./errors";
import type {
	AnyMcpPrompt,
	AnyMcpTool,
	McpPrincipal,
	McpToolCall,
	McpUserPrincipal,
} from "./types";

export type McpEndpointOptions = {
	name: string;
	/** Use your APP_VERSION. */
	version: string;
	/** `required`: anonymous callers get 401, which starts the client's auth flow. */
	auth: "optional" | "required";
	/** `WWW-Authenticate` of that 401, e.g. an RFC 9728 `Bearer resource_metadata="…"` pointer. */
	challenge?: string;
	tools: readonly AnyMcpTool[];
	prompts?: readonly AnyMcpPrompt[];
	/** Always-loaded server instructions (keep < 4 KB). */
	instructions?: string | ((principal: McpPrincipal) => string | undefined);
	/** Verifies the credential; return a principal, or a `Response` (401/402/429) to stop. */
	resolvePrincipal: (request: Request) => Promise<McpPrincipal | Response>;
	/**
	 * Middleware around every tool call (quotas, auditing, metering), after access checks and validation.
	 * Throw `McpToolError` for a caller-safe message; other errors become "Internal error".
	 */
	wrapTool?: (
		call: McpToolCall,
		next: () => Promise<unknown>,
	) => Promise<unknown>;
	/** Unexpected errors; details never reach the client. */
	onError?: (error: unknown, meta: { tool?: string; prompt?: string }) => void;
};

const PRINCIPAL_KEY = "fuutuPrincipal";

const DEFAULT_CHALLENGE = 'Bearer realm="mcp"';

const unauthorized = (challenge: string) =>
	new Response(
		JSON.stringify({
			jsonrpc: "2.0",
			id: null,
			error: { code: -32001, message: "Authentication required" },
		}),
		{
			status: 401,
			headers: {
				"content-type": "application/json",
				"www-authenticate": challenge,
			},
		},
	);

function toToolResult(value: unknown) {
	if (typeof value === "string") {
		return { content: [{ type: "text" as const, text: value }] };
	}
	const text = JSON.stringify(value ?? null);
	const isRecord =
		typeof value === "object" && value !== null && !Array.isArray(value);
	return {
		content: [{ type: "text" as const, text }],
		...(isRecord
			? { structuredContent: value as Record<string, unknown> }
			: {}),
	};
}

function toolError(message: string) {
	return {
		isError: true,
		content: [{ type: "text" as const, text: message }],
	};
}

function principalFrom(authInfo: AuthInfo | undefined): McpPrincipal {
	const principal = authInfo?.extra?.[PRINCIPAL_KEY];
	return principal ? (principal as McpUserPrincipal) : { kind: "anonymous" };
}

/**
 * Stateless MCP endpoint for any fetch-based router. Each request gets a fresh server that registers
 * only what the principal may access, so hidden tools are neither listed nor callable.
 */
export function createMcpEndpoint(options: McpEndpointOptions) {
	const handler = createMcpHandler(
		({ authInfo, requestInfo }) => {
			const principal = principalFrom(authInfo);
			const request = requestInfo ?? new Request("http://localhost/");
			const instructions =
				typeof options.instructions === "function"
					? options.instructions(principal)
					: options.instructions;
			const server = new McpServer(
				{ name: options.name, version: options.version },
				instructions ? { instructions } : undefined,
			);

			for (const tool of options.tools) {
				if (!canAccess(tool.access, principal)) continue;
				server.registerTool(
					tool.name,
					{
						title: tool.title,
						description: tool.description,
						inputSchema: tool.input,
						annotations: tool.annotations,
					},
					async (input: unknown) => {
						const run = () => tool.handler(input, { principal, request });
						try {
							return toToolResult(
								await (options.wrapTool
									? options.wrapTool({ tool, input, principal, request }, run)
									: run()),
							);
						} catch (error) {
							if (error instanceof McpToolError) {
								return toolError(error.message);
							}
							options.onError?.(error, { tool: tool.name });
							return toolError("Internal error");
						}
					},
				);
			}

			for (const prompt of options.prompts ?? []) {
				if (!canAccess(prompt.access, principal)) continue;
				server.registerPrompt(
					prompt.name,
					{
						title: prompt.title,
						description: prompt.description,
						...(prompt.args ? { argsSchema: prompt.args } : {}),
					},
					async (args: unknown) => {
						try {
							const text = await prompt.render(args ?? {}, {
								principal,
								request,
							});
							return {
								messages: [
									{
										role: "user" as const,
										content: { type: "text" as const, text },
									},
								],
							};
						} catch (error) {
							options.onError?.(error, { prompt: prompt.name });
							throw new Error("Internal error");
						}
					},
				);
			}

			return server;
		},
		{
			onerror: (error) => options.onError?.(error, {}),
		},
	);

	return async function handle(request: Request): Promise<Response> {
		const resolved = await options.resolvePrincipal(request);
		if (resolved instanceof Response) return resolved;
		if (options.auth === "required" && resolved.kind === "anonymous") {
			return unauthorized(options.challenge ?? DEFAULT_CHALLENGE);
		}
		const authInfo: AuthInfo | undefined =
			resolved.kind === "user"
				? {
						token: resolved.credentialId,
						clientId: resolved.credentialId,
						scopes: [...resolved.scopes],
						extra: { [PRINCIPAL_KEY]: resolved },
					}
				: undefined;
		return handler.fetch(request, authInfo ? { authInfo } : undefined);
	};
}
