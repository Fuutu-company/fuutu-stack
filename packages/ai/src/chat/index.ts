/** The chat's AI SDK glue: callers never import `ai` directly. */
export type { ToolApprovalConfiguration, ToolSet, UIMessageChunk } from "ai";
export { createIdGenerator, tool } from "ai";
export type {
	ChatCapabilityId,
	ChatCapabilityOption,
	ChatModelOption,
	ReasoningEffort,
} from "../config";
export {
	applyToolApprovals,
	type ChatToolApprovalDecision,
	hasReplyContent,
	messageText,
	settleInterruptedApprovals,
} from "./approvals";
export {
	type ChatMessageCapabilities,
	type ChatMessageMetadata,
	type ChatStreamEnd,
	type ChatUIMessage,
	type ChatUsage,
	type CreateChatStreamOptions,
	createChatStream,
	InvalidChatHistoryError,
	validateChatHistory,
} from "./create-chat-stream";
export { type ChatImage, generateChatImage, IMAGE_TOOL } from "./image";
