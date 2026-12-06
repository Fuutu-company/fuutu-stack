import type { ToolSet } from "@fuutu/ai/chat";
import type { KnownPermission } from "@fuutu/rbac";

/** Who the chat is talking to — tools act on the caller's behalf only. */
export type ChatToolContext = {
	userId: string;
	conversationId: string;
	/** The conversation's organization; null for a personal chat. */
	organizationId: string | null;
	/**
	 * Whether the caller may do `permission` where the chat lives: their
	 * current org role in an org chat (an org-pinned API key only in its own
	 * org), their system role in a personal chat. Check it in `execute` —
	 * `requireChatPermission` — before a tool reads or changes anything a
	 * plain API call would guard with the same permission.
	 */
	can: (permission: KnownPermission) => Promise<boolean>;
};

/**
 * One chat tool: the AI SDK tool plus its approval policy. The default is
 * `user-approval`: the reply pauses until the user approves or denies the
 * call. `auto` runs without asking — only for read-only tools without
 * private data (e.g. the current time).
 */
export type ChatToolDefinition = {
	tool: ToolSet[string];
	approval?: "auto" | "user-approval";
};

/** Builds a tool for one request, with the caller's context. */
export type ChatToolFactory = (context: ChatToolContext) => ChatToolDefinition;

/** Identity helper for typing a tool factory. */
export function defineChatTool(factory: ChatToolFactory): ChatToolFactory {
	return factory;
}

/** A tool call the caller has no permission for (the model sees the message). */
export class ChatToolPermissionError extends Error {
	constructor(permission: KnownPermission) {
		super(`Not allowed: this action needs the "${permission}" permission.`);
		this.name = "ChatToolPermissionError";
	}
}

/** Throws `ChatToolPermissionError` unless the caller has `permission`. */
export async function requireChatPermission(
	context: ChatToolContext,
	permission: KnownPermission,
): Promise<void> {
	if (!(await context.can(permission))) {
		throw new ChatToolPermissionError(permission);
	}
}
