import type { z } from "zod";

/** An authenticated MCP caller, resolved server-side from its credential. */
export type McpUserPrincipal = {
	kind: "user";
	via: "api-key" | "oauth";
	/** For audit and rate limiting. */
	credentialId: string;
	/** OAuth `azp`; OAuth callers only. */
	clientId?: string;
	userId: string;
	organizationId: string | null;
	orgRole: string | null;
	systemRole: string | null;
	scopes: readonly string[];
};

export type McpPrincipal = { kind: "anonymous" } | McpUserPrincipal;

/** Who may see and call a tool or prompt: `"public"`, `"authenticated"`, or a predicate (e.g. `requireScopes`). */
export type McpAccess =
	| "public"
	| "authenticated"
	| ((principal: McpUserPrincipal) => boolean);

export type McpContext<A extends McpAccess> = {
	principal: A extends "public" ? McpPrincipal : McpUserPrincipal;
	request: Request;
};

export type McpToolAnnotations = {
	readOnlyHint?: boolean;
	destructiveHint?: boolean;
	idempotentHint?: boolean;
	openWorldHint?: boolean;
};

export type McpToolDefinition<
	I extends z.ZodObject = z.ZodObject,
	A extends McpAccess = McpAccess,
> = {
	/** snake_case, unique per endpoint. */
	name: string;
	title?: string;
	/** Shown to the model — say what it does and when to use it. */
	description: string;
	access: A;
	input: I;
	annotations?: McpToolAnnotations;
	/** JSON-serialisable data or a string; throw for a tool error. */
	handler: (input: z.infer<I>, ctx: McpContext<A>) => Promise<unknown>;
};

export type McpPromptDefinition<
	I extends z.ZodObject = z.ZodObject,
	A extends McpAccess = McpAccess,
> = {
	name: string;
	title?: string;
	description: string;
	access: A;
	args?: I;
	/** Prompt text sent as a user message. */
	render: (args: z.infer<I>, ctx: McpContext<A>) => string | Promise<string>;
};

// biome-ignore lint/suspicious/noExplicitAny: heterogeneous registries need erased generics; definitions stay fully typed via defineMcpTool/defineMcpPrompt.
export type AnyMcpTool = McpToolDefinition<any, any>;
// biome-ignore lint/suspicious/noExplicitAny: see AnyMcpTool.
export type AnyMcpPrompt = McpPromptDefinition<any, any>;

/** One tool invocation, as seen by `createMcpEndpoint({ wrapTool })`. */
export type McpToolCall = {
	tool: AnyMcpTool;
	input: unknown;
	principal: McpPrincipal;
	request: Request;
};
