import type { ToolApprovalConfiguration, ToolSet } from "@fuutu/ai/chat";
import { appChatTools } from "./app-chat-tools";
import type { ChatToolContext, ChatToolFactory } from "./define-chat-tool";
import { kitChatTools } from "./kit-chat-tools";

export type { ChatToolContext } from "./define-chat-tool";
export {
	ChatToolPermissionError,
	defineChatTool,
	requireChatPermission,
} from "./define-chat-tool";
export { createChatPermissionChecker } from "./permissions";

/** Kit tools merged with the app's (the app wins; `null` removes a tool). */
export function chatToolFactories(): Record<string, ChatToolFactory> {
	const merged: Record<string, ChatToolFactory | null> = {
		...kitChatTools,
		...appChatTools,
	};
	return Object.fromEntries(
		Object.entries(merged).filter(
			(entry): entry is [string, ChatToolFactory] => entry[1] !== null,
		),
	);
}

/**
 * The tool set and approval policy for one chat request. Every tool asks
 * the user first unless its definition says `approval: "auto"`.
 */
export function buildChatTools(context: ChatToolContext): {
	tools: ToolSet;
	toolApproval: ToolApprovalConfiguration<ToolSet, never>;
} {
	const tools: ToolSet = {};
	const toolApproval: Record<string, "user-approval"> = {};
	for (const [name, factory] of Object.entries(chatToolFactories())) {
		const definition = factory(context);
		tools[name] = definition.tool;
		if (definition.approval !== "auto") toolApproval[name] = "user-approval";
	}
	return { tools, toolApproval };
}
