import { tool } from "@fuutu/ai/chat";
import { updateConversationTitle } from "@fuutu/db";
import { z } from "zod";
import { type ChatToolFactory, defineChatTool } from "./define-chat-tool";

/**
 * The kit's example tools: one that runs on its own and one that needs the
 * user's approval. Replace or extend them in `app-chat-tools.ts`.
 */
export const kitChatTools: Record<string, ChatToolFactory> = {
	getCurrentTime: defineChatTool(() => ({
		tool: tool({
			description:
				"Get the current date and time (UTC, ISO 8601). Use it for questions about today, the time or relative dates.",
			inputSchema: z.object({}),
			execute: async () => ({ iso: new Date().toISOString() }),
		}),
	})),
	renameConversation: defineChatTool(({ conversationId, userId }) => ({
		approval: "user-approval",
		tool: tool({
			description:
				"Rename the current conversation. Only when the user asks for a new title.",
			inputSchema: z.object({
				title: z.string().trim().min(1).max(80).describe("The new title"),
			}),
			execute: async ({ title }) => {
				const updated = await updateConversationTitle(
					conversationId,
					userId,
					title,
				);
				return updated ? { title: updated.title } : { error: "not found" };
			},
		}),
	})),
};
