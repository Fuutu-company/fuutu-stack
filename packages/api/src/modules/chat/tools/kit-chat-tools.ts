import { tool } from "@fuutu/ai/chat";
import { updateConversationTitle } from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";
import { z } from "zod";
import {
	type ChatToolFactory,
	defineChatTool,
	requireChatPermission,
} from "./define-chat-tool";

/**
 * The kit's example tools: two that run on their own (`approval: "auto"`,
 * read-only, nothing private — `createPlan` only displays a plan) and one
 * that asks first (the default) and
 * checks the caller's permission like the API would. Replace or extend
 * them in `app-chat-tools.ts`.
 */
export const kitChatTools: Record<string, ChatToolFactory> = {
	getCurrentTime: defineChatTool(() => ({
		approval: "auto",
		tool: tool({
			description:
				"Get the current date and time (UTC, ISO 8601). Use it for questions about today, the time or relative dates.",
			inputSchema: z.object({}),
			execute: async () => ({ iso: new Date().toISOString() }),
		}),
	})),
	createPlan: defineChatTool(() => ({
		approval: "auto",
		tool: tool({
			description:
				"Show the user a step-by-step plan before multi-step work (a project, a launch, a migration). The chat renders it as a plan with tasks.",
			inputSchema: z.object({
				title: z.string().trim().min(1).max(120),
				description: z.string().trim().max(500).optional(),
				steps: z
					.array(
						z.object({
							title: z.string().trim().min(1).max(120),
							description: z.string().trim().max(500).optional(),
						}),
					)
					.min(1)
					.max(12),
			}),
			// Display only: the plan comes back as the result the UI renders.
			execute: async (plan) => plan,
		}),
	})),
	renameConversation: defineChatTool((context) => ({
		tool: tool({
			description:
				"Rename the current conversation. Only when the user asks for a new title.",
			inputSchema: z.object({
				title: z.string().trim().min(1).max(80).describe("The new title"),
			}),
			execute: async ({ title }) => {
				await requireChatPermission(context, PERMISSIONS.CHAT.UPDATE);
				const updated = await updateConversationTitle(
					context.conversationId,
					context.userId,
					title,
				);
				return updated ? { title: updated.title } : { error: "not found" };
			},
		}),
	})),
};
