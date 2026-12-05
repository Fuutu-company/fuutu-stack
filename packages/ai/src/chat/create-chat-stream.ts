import { createLogger } from "@fuutu/logs";
import {
	convertToModelMessages,
	type IdGenerator,
	isStepCount,
	type LanguageModel,
	type LanguageModelUsage,
	streamText,
	type TextStreamPart,
	type ToolApprovalConfiguration,
	type ToolSet,
	toUIMessageStream,
	type UIMessage,
	type UIMessageChunk,
	type UIMessageStreamOutcome,
	validateUIMessages,
} from "ai";

const log = createLogger({ scope: "ai:chat-stream" });

/** Metadata the server attaches to every assistant message. */
export type ChatMessageMetadata = {
	/** Model id that produced the reply. */
	model?: string;
	/** Total tokens of the reply as reported by the provider (all steps). */
	totalTokens?: number;
	/** Prompt tokens of the reply (all steps) — the context in use. */
	inputTokens?: number;
	/** Generated tokens of the reply (all steps). */
	outputTokens?: number;
	/** The reply is scripted demo output (a mode the provider cannot do). */
	demo?: boolean;
};

/** A chat UI message — text, reasoning, files and tool parts. */
export type ChatUIMessage = UIMessage<ChatMessageMetadata>;

/** Token usage of one reply; `reported` is false when the provider sent none. */
export type ChatUsage = {
	inputTokens: number;
	outputTokens: number;
	reported: boolean;
};

export type ChatStreamEnd = {
	/** The assistant message as sent to the client (a continued one included). */
	responseMessage: ChatUIMessage;
	/** True when the reply continued the last original assistant message. */
	isContinuation: boolean;
	/** completed · failed · aborted (stop or disconnect) · unknown. */
	outcome: UIMessageStreamOutcome["status"];
	/**
	 * Provider-reported usage of all steps — for a stopped or failed reply
	 * the sum of the steps that finished; null when none did.
	 */
	usage: ChatUsage | null;
};

export type CreateChatStreamOptions = {
	model: LanguageModel;
	/** Full history (oldest first) ending with the message to answer. */
	messages: ChatUIMessage[];
	/** Server-owned system instructions. */
	instructions: string;
	tools?: ToolSet;
	toolApproval?: ToolApprovalConfiguration<ToolSet, never>;
	/** HMAC secret binding approval requests to this server. */
	approvalSecret?: string;
	maxSteps: number;
	/** The reply is scripted demo output — marked in the message metadata. */
	demo?: boolean;
	maxOutputTokens?: number;
	abortSignal?: AbortSignal;
	generateMessageId: IdGenerator;
	/** Called once with the final message — persist and bill here. */
	onEnd: (event: ChatStreamEnd) => Promise<void> | void;
};

/** Thrown when the stored or sent history does not match the tool set. */
export class InvalidChatHistoryError extends Error {
	constructor(cause: unknown) {
		super("Invalid chat history", { cause });
		this.name = "InvalidChatHistoryError";
	}
}

function toChatUsage(usage: LanguageModelUsage | undefined): ChatUsage | null {
	if (!usage) return null;
	const { inputTokens, outputTokens } = usage;
	if (inputTokens === undefined && outputTokens === undefined) return null;
	return {
		inputTokens: inputTokens ?? 0,
		outputTokens: outputTokens ?? 0,
		reported: true,
	};
}

function addUsage(sum: ChatUsage | null, step: ChatUsage | null) {
	if (!step) return sum;
	if (!sum) return step;
	return {
		inputTokens: sum.inputTokens + step.inputTokens,
		outputTokens: sum.outputTokens + step.outputTokens,
		reported: true,
	};
}

/**
 * Files an assistant generated (images) stay in the history for the UI
 * but are not sent back to the model — models accept files from users only.
 */
function withoutGeneratedFiles(messages: ChatUIMessage[]): ChatUIMessage[] {
	return messages.map((message) =>
		message.role === "assistant" &&
		message.parts.some((part) => part.type === "file")
			? { ...message, parts: message.parts.filter((p) => p.type !== "file") }
			: message,
	);
}

/**
 * Checks a history against the tool set without calling a model — run it
 * before anything is written, so an invalid history changes nothing.
 * Throws `InvalidChatHistoryError`.
 */
export async function validateChatHistory(
	messages: ChatUIMessage[],
	tools?: ToolSet,
): Promise<ChatUIMessage[]> {
	try {
		return await validateUIMessages<ChatUIMessage>({
			messages,
			tools: tools as never,
		});
	} catch (error) {
		throw new InvalidChatHistoryError(error);
	}
}

/**
 * Streams one assistant reply as AI SDK UI message chunks — the only place
 * in the kit that calls `streamText`. The caller loads the history from
 * the database, applies approvals, and persists + bills in `onEnd`, which
 * also runs for a failed, stopped or disconnected stream (with what was
 * generated so far).
 */
export async function createChatStream(
	options: CreateChatStreamOptions,
): Promise<ReadableStream<UIMessageChunk<ChatMessageMetadata>>> {
	const validated = await validateChatHistory(options.messages, options.tools);
	const modelMessages = await convertToModelMessages(
		withoutGeneratedFiles(validated),
		{
			tools: options.tools,
			ignoreIncompleteToolCalls: true,
		},
	);

	const result = streamText({
		model: options.model,
		instructions: options.instructions,
		messages: modelMessages,
		tools: options.tools,
		toolApproval: options.toolApproval,
		experimental_toolApprovalSecret: options.approvalSecret,
		stopWhen: isStepCount(options.maxSteps),
		maxOutputTokens: options.maxOutputTokens,
		abortSignal: options.abortSignal,
	});

	// The `finish` part carries the usage of all steps. A stopped or failed
	// stream never sees it — it is billed with the steps that finished
	// (`finish-step`), or on the estimate when not even one step did.
	let usage: LanguageModelUsage | undefined;
	let stepUsage: ChatUsage | null = null;
	const tapped = result.stream.pipeThrough(
		new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
			transform(part, controller) {
				if (part.type === "finish-step") {
					stepUsage = addUsage(stepUsage, toChatUsage(part.usage));
				} else if (part.type === "finish") {
					usage = part.totalUsage;
				}
				controller.enqueue(part);
			},
		}),
	);

	const modelId =
		typeof options.model === "string" ? options.model : options.model.modelId;

	return toUIMessageStream<ToolSet, ChatUIMessage>({
		stream: tapped,
		tools: options.tools,
		originalMessages: validated,
		generateMessageId: options.generateMessageId,
		sendReasoning: true,
		sendSources: true,
		messageMetadata: ({ part }) => {
			const demo = options.demo === true ? { demo: true } : {};
			if (part.type === "start") return { model: modelId, ...demo };
			if (part.type === "finish") {
				return {
					model: modelId,
					...demo,
					totalTokens: part.totalUsage.totalTokens,
					inputTokens: part.totalUsage.inputTokens,
					outputTokens: part.totalUsage.outputTokens,
				};
			}
			return undefined;
		},
		onError: (error) => {
			log.error("Chat stream failed", { err: error });
			return "The AI provider failed to answer.";
		},
		onEnd: async (event) => {
			try {
				await options.onEnd({
					responseMessage: event.responseMessage,
					isContinuation: event.isContinuation,
					outcome:
						event.isAborted || event.isCancelled
							? "aborted"
							: event.outcome.status,
					usage: toChatUsage(usage) ?? stepUsage,
				});
			} catch (err) {
				log.error("Chat stream onEnd failed", { err });
			}
		},
	});
}
