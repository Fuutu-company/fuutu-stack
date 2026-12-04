import type { ToolSet } from "@fuutu/ai/chat";

/** Who the chat is talking to — tools act on the caller's behalf only. */
export type ChatToolContext = {
	userId: string;
	conversationId: string;
	/** The conversation's organization; null for a personal chat. */
	organizationId: string | null;
};

/**
 * One chat tool: the AI SDK tool plus its approval policy.
 * `user-approval` pauses the reply until the user approves or denies the
 * call in the chat; use it for every tool that changes data, spends money,
 * sends messages or reads private data.
 */
export type ChatToolDefinition = {
	tool: ToolSet[string];
	approval?: "user-approval";
};

/** Builds a tool for one request, with the caller's context. */
export type ChatToolFactory = (context: ChatToolContext) => ChatToolDefinition;

/** Identity helper for typing a tool factory. */
export function defineChatTool(factory: ChatToolFactory): ChatToolFactory {
	return factory;
}
