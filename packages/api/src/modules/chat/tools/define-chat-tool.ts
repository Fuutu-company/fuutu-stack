import type { ToolSet } from "@fuutu/ai/chat";
import type { KnownPermission } from "@fuutu/rbac";

/** Tools act on the caller's behalf only. */
export type ChatToolContext = {
	userId: string;
	conversationId: string;
	/** null for a personal chat. */
	organizationId: string | null;
	/** Org role in an org chat, system role otherwise. Check it (`requireChatPermission`) in `execute`. */
	can: (permission: KnownPermission) => Promise<boolean>;
};

/** An AI SDK tool plus its approval policy (default `user-approval`; `auto` only for read-only tools). */
export type ChatToolDefinition = {
	tool: ToolSet[string];
	approval?: "auto" | "user-approval";
};

export type ChatToolFactory = (context: ChatToolContext) => ChatToolDefinition;

export function defineChatTool(factory: ChatToolFactory): ChatToolFactory {
	return factory;
}

/** The model sees the message. */
export class ChatToolPermissionError extends Error {
	constructor(permission: KnownPermission) {
		super(`Not allowed: this action needs the "${permission}" permission.`);
		this.name = "ChatToolPermissionError";
	}
}

export async function requireChatPermission(
	context: ChatToolContext,
	permission: KnownPermission,
): Promise<void> {
	if (!(await context.can(permission))) {
		throw new ChatToolPermissionError(permission);
	}
}
