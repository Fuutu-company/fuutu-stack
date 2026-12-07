import type { ChatToolFactory } from "./define-chat-tool";

/**
 * App-owned chat tools. A kit tool's name replaces it; `null` removes it. Tools act with the caller's
 * rights: check `requireChatPermission` and scope every query; `approval: "auto"` only for read-only tools.
 * Docs: ai/chat
 */
export const appChatTools: Record<string, ChatToolFactory | null> = {};
