import { eventIteratorToUnproxiedDataStream } from "@orpc/client";
import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import { isToolUIPart } from "ai";

/** The capabilities switched on for a message (`aiConfig.chatCapabilities`). */
export type SendCapabilities = {
	reasoning?: "low" | "medium" | "high";
	search?: boolean;
	image?: boolean;
};

const EFFORTS = ["low", "medium", "high"] as const;

/** Only the known capability fields, typed — anything else is dropped. */
export function toSendCapabilities(value: unknown): SendCapabilities {
	if (!value || typeof value !== "object") return {};
	const raw = value as Record<string, unknown>;
	const reasoning = EFFORTS.find((effort) => effort === raw.reasoning);
	return {
		...(reasoning ? { reasoning } : {}),
		...(raw.search === true ? { search: true } : {}),
		...(raw.image === true ? { image: true } : {}),
	};
}

/** The `chat.messages.send` input (see packages/api …/procedures/send.ts). */
export type SendMessageRequest =
	| {
			trigger: "submit";
			conversationId: string;
			model?: string;
			capabilities?: SendCapabilities;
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
			capabilities?: SendCapabilities;
			messageId?: string;
	  }
	| {
			trigger: "approve";
			conversationId: string;
			model?: string;
			capabilities?: SendCapabilities;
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
	capabilities?: SendCapabilities;
}): SendMessageRequest | null {
	const { conversationId, model, capabilities } = options;
	if (options.trigger === "regenerate-message") {
		return {
			trigger: "regenerate",
			conversationId,
			model,
			capabilities,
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
			capabilities,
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
		? { trigger: "approve", conversationId, model, capabilities, approvals }
		: null;
}

type SendFn = (
	input: SendMessageRequest,
	options: { signal?: AbortSignal },
) => Promise<AsyncIterator<unknown>>;

/**
 * `useChat` transport over the oRPC `chat.messages.send` procedure — same
 * cookie auth, rate limits and error format as every other API call. The
 * conversation id is the chat id; `body.model` and `body.capabilities`
 * pick the model and what it may use.
 */
export class OrpcChatTransport implements ChatTransport<UIMessage> {
	constructor(private readonly send: SendFn) {}

	async sendMessages(
		options: Parameters<ChatTransport<UIMessage>["sendMessages"]>[0],
	): Promise<ReadableStream<UIMessageChunk>> {
		const body = (options.body ?? {}) as {
			model?: unknown;
			capabilities?: unknown;
		};
		const request = toSendRequest({
			conversationId: options.chatId,
			trigger: options.trigger,
			messageId: options.messageId,
			messages: options.messages,
			model: typeof body.model === "string" ? body.model : undefined,
			capabilities: toSendCapabilities(body.capabilities),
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
