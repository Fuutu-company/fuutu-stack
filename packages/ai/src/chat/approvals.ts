import { isToolUIPart } from "ai";
import type { ChatUIMessage } from "./create-chat-stream";

export type ChatToolApprovalDecision = {
	approvalId: string;
	approved: boolean;
	reason?: string;
};

/** Returns decisions that matched no pending approval, so the caller can reject forged or stale requests. */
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

/** Stored in `ChatMessage.content`. */
export function messageText(message: Pick<ChatUIMessage, "parts">): string {
	return message.parts
		.map((part) => (part.type === "text" ? part.text : ""))
		.filter(Boolean)
		.join("\n\n");
}

/**
 * Approved/denied calls that never finished: the AI SDK would rerun an approved
 * one, so it becomes an "interrupted" error. Apply to every loaded history
 * before adding new approvals.
 */
export function settleInterruptedApprovals(
	messages: ChatUIMessage[],
): ChatUIMessage[] {
	return messages.map((message) => {
		if (
			!message.parts.some(
				(p) => isToolUIPart(p) && p.state === "approval-responded",
			)
		) {
			return message;
		}
		const parts = message.parts.map((part) => {
			if (!isToolUIPart(part) || part.state !== "approval-responded") {
				return part;
			}
			const { approval, ...rest } = part;
			return approval.approved
				? {
						...rest,
						state: "output-error" as const,
						errorText: "The action was interrupted before it finished.",
						approval: { ...approval, approved: true as const },
					}
				: {
						...rest,
						state: "output-denied" as const,
						approval: { ...approval, approved: false as const },
					};
		});
		return { ...message, parts: parts as ChatUIMessage["parts"] };
	});
}

/** Anything beyond step markers. */
export function hasReplyContent(
	message: Pick<ChatUIMessage, "parts">,
): boolean {
	return message.parts.some((part) => part.type !== "step-start");
}
