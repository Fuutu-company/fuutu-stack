import type { ChatToolFactory } from "./define-chat-tool";

/**
 * App-owned chat tools — add yours here; kit updates never touch this file.
 * A tool with the name of a kit tool replaces it; map a kit tool name to
 * `null` to remove it.
 *
 * @example
 * export const appChatTools = {
 *   createContact: defineChatTool(({ organizationId, userId }) => ({
 *     approval: "user-approval",
 *     tool: tool({
 *       description: "Create a CRM contact",
 *       inputSchema: z.object({ name: z.string(), email: z.email() }),
 *       execute: async (input) => createContact({ ...input, organizationId, userId }),
 *     }),
 *   })),
 * } satisfies Record<string, ChatToolFactory | null>;
 */
export const appChatTools: Record<string, ChatToolFactory | null> = {};
