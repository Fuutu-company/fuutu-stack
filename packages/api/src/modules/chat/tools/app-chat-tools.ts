import type { ChatToolFactory } from "./define-chat-tool";

/**
 * App-owned chat tools — add yours here; kit updates never touch this file.
 * A tool with the name of a kit tool replaces it; map a kit tool name to
 * `null` to remove it.
 *
 * Every tool asks the user before it runs; `approval: "auto"` only for
 * read-only tools without private data. A tool acts for the caller with
 * the caller's rights: check the permission the matching API call needs
 * (`requireChatPermission`) and scope every query by `userId` /
 * `organizationId`.
 *
 * @example
 * export const appChatTools = {
 *   createContact: defineChatTool((ctx) => ({
 *     tool: tool({
 *       description: "Create a CRM contact",
 *       inputSchema: z.object({ name: z.string(), email: z.email() }),
 *       execute: async (input) => {
 *         await requireChatPermission(ctx, PERMISSIONS.CRM.CREATE);
 *         return createContact({
 *           ...input,
 *           organizationId: ctx.organizationId,
 *           userId: ctx.userId,
 *         });
 *       },
 *     }),
 *   })),
 * } satisfies Record<string, ChatToolFactory | null>;
 */
export const appChatTools: Record<string, ChatToolFactory | null> = {};
