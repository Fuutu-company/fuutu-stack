import { eventIteratorToUnproxiedDataStream } from "@orpc/client";
import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import { isToolUIPart } from "ai";

/** The `chat.messages.send` input (see packages/api …/procedures/send.ts). */
export type SendMessageRequest =
	| {
			trigger: "submit";
			conversationId: string;
			model?: string;
			message: {
				id: string;
				role: "user";
				parts: Array<
					| { type: "text"; text: string }
					| { type: "file"; mediaType: string; filename?: string; url: string }
				>;
			};
	  }
	| {
			trigger: "regenerate";
			conversationId: string;
			model?: string;
			messageId?: string;
	  }
	| {
			trigger: "approve";
			conversationId: string;
			model?: string;
			approvals: Array<{
				approvalId: string;
				approved: boolean;
				reason?: string;
			}>;
	  };

/**
 * Maps a `useChat` request onto the API: the server keeps the history, so
 * only the new user message, the message to regenerate or the approval
 * decisions are sent. `null` when there is nothing to send.
 */
export function toSendRequest(options: {
	conversationId: string;
	trigger: "submit-message" | "regenerate-message";
	messageId?: string;
	messages: UIMessage[];
	model?: string;
}): SendMessageRequest | null {
	const { conversationId, model } = options;
	if (options.trigger === "regenerate-message") {
		return {
			trigger: "regenerate",
			conversationId,
			model,
			messageId: options.messageId,
		};
	}
	const last = options.messages.at(-1);
	if (!last) return null;
	if (last.role === "user") {
		const parts: Extract<
			SendMessageRequest,
			{ trigger: "submit" }
		>["message"]["parts"] = [];
		for (const part of last.parts) {
			if (part.type === "text" && part.text.trim()) {
				parts.push({ type: "text", text: part.text });
			} else if (part.type === "file") {
				parts.push({
					type: "file",
					mediaType: part.mediaType,
					url: part.url,
					...(part.filename ? { filename: part.filename } : {}),
				});
			}
		}
		return {
			trigger: "submit",
			conversationId,
			model,
			message: { id: last.id, role: "user", parts },
		};
	}
	const approvals = last.parts.flatMap((part) =>
		isToolUIPart(part) && part.state === "approval-responded"
			? [
					{
						approvalId: part.approval.id,
						approved: part.approval.approved,
						...(part.approval.reason ? { reason: part.approval.reason } : {}),
					},
				]
			: [],
	);
	return approvals.length > 0
		? { trigger: "approve", conversationId, model, approvals }
		: null;
}

type SendFn = (
	input: SendMessageRequest,
	options: { signal?: AbortSignal },
) => Promise<AsyncIterator<unknown>>;

/**
 * `useChat` transport over the oRPC `chat.messages.send` procedure — same
 * cookie auth, rate limits and error format as every other API call. The
 * conversation id is the chat id; `body.model` picks the model.
 */
export class OrpcChatTransport implements ChatTransport<UIMessage> {
	constructor(private readonly send: SendFn) {}

	async sendMessages(
		options: Parameters<ChatTransport<UIMessage>["sendMessages"]>[0],
	): Promise<ReadableStream<UIMessageChunk>> {
		const body = (options.body ?? {}) as { model?: unknown };
		const request = toSendRequest({
			conversationId: options.chatId,
			trigger: options.trigger,
			messageId: options.messageId,
			messages: options.messages,
			model: typeof body.model === "string" ? body.model : undefined,
		});
		if (!request) {
			return new ReadableStream({ start: (c) => c.close() });
		}
		const iterator = await this.send(request, { signal: options.abortSignal });
		return eventIteratorToUnproxiedDataStream(
			iterator as AsyncIterator<UIMessageChunk> as never,
		) as ReadableStream<UIMessageChunk>;
	}

	async reconnectToStream(): Promise<ReadableStream<UIMessageChunk> | null> {
		// Replies are not resumable; a reload shows the stored messages.
		return null;
	}
}
