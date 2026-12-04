import { isToolUIPart } from "ai";
import type { ChatUIMessage } from "./create-chat-stream";

/** A user's decision on one pending tool approval. */
export type ChatToolApprovalDecision = {
	approvalId: string;
	approved: boolean;
	reason?: string;
};

/**
 * Applies the user's decisions to the `approval-requested` tool parts of a
 * stored assistant message. Only pending approvals of that message can be
 * answered: the result lists every decision that matched none, so the
 * caller can reject a forged or stale request.
 */
export function applyToolApprovals(
	message: ChatUIMessage,
	decisions: ChatToolApprovalDecision[],
): { message: ChatUIMessage; unknownApprovalIds: string[] } {
	const pending = new Map(decisions.map((d) => [d.approvalId, d]));
	const parts = message.parts.map((part) => {
		if (!isToolUIPart(part) || part.state !== "approval-requested") {
			return part;
		}
		const decision = pending.get(part.approval.id);
		if (!decision) return part;
		pending.delete(part.approval.id);
		return {
			...part,
			state: "approval-responded" as const,
			approval: {
				...part.approval,
				approved: decision.approved,
				...(decision.reason ? { reason: decision.reason } : {}),
			},
		};
	});
	return {
		message: { ...message, parts: parts as ChatUIMessage["parts"] },
		unknownApprovalIds: [...pending.keys()],
	};
}

/** Plain text of a message's text parts — stored in `ChatMessage.content`. */
export function messageText(message: Pick<ChatUIMessage, "parts">): string {
	return message.parts
		.map((part) => (part.type === "text" ? part.text : ""))
		.filter(Boolean)
		.join("\n\n");
}
