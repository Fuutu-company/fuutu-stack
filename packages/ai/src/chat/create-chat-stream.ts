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

/** Stored so a conversation keeps the capabilities a reply ran with. */
export type ChatMessageCapabilities = {
	reasoning?: "low" | "medium" | "high";
	search?: boolean;
	image?: boolean;
};

export type ChatMessageMetadata = {
	model?: string;
	/** Provider-reported, all steps. */
	totalTokens?: number;
	/** All steps; the context in use. */
	inputTokens?: number;
	outputTokens?: number;
	/** Partly scripted demo output. */
	demo?: boolean;
	/** Restored when the chat opens. */
	capabilities?: ChatMessageCapabilities;
};

export type ChatUIMessage = UIMessage<ChatMessageMetadata>;

/** Token usage of one reply; `reported` is false when the provider sent none. */
export type ChatUsage = {
	inputTokens: number;
	outputTokens: number;
	reported: boolean;
};

export type ChatStreamEnd = {
	responseMessage: ChatUIMessage;
	isContinuation: boolean;
	/** "aborted" = stop or disconnect. */
	outcome: UIMessageStreamOutcome["status"];
	/** For a stopped or failed reply: the finished steps; null when none finished. */
	usage: ChatUsage | null;
	/** Finished model requests, e.g. one web search each. */
	steps: number;
};

export type CreateChatStreamOptions = {
	model: LanguageModel;
	/** Oldest first, ending with the message to answer. */
	messages: ChatUIMessage[];
	instructions: string;
	tools?: ToolSet;
	/** Default: all. The others stay in `tools` so stored calls still validate. */
	activeTools?: string[];
	toolApproval?: ToolApprovalConfiguration<ToolSet, never>;
	/** Binds approval requests to this server. */
	approvalSecret?: string;
	maxSteps: number;
	demo?: boolean;
	/** Undefined = provider default. */
	reasoning?: "low" | "medium" | "high";
	capabilities?: ChatMessageCapabilities;
	maxOutputTokens?: number;
	abortSignal?: AbortSignal;
	generateMessageId: IdGenerator;
	/** Called once with the final message: persist and bill here. */
	onEnd: (event: ChatStreamEnd) => Promise<void> | void;
};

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

/** Models accept files from users only, so generated images are not sent back. */
function withoutGeneratedFiles(messages: ChatUIMessage[]): ChatUIMessage[] {
	return messages.map((message) =>
		message.role === "assistant" &&
		message.parts.some((part) => part.type === "file")
			? { ...message, parts: message.parts.filter((p) => p.type !== "file") }
			: message,
	);
}

/** Run before anything is written, so an invalid history changes nothing. */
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
 * The only `streamText` call in the kit. `onEnd` also runs for failed, stopped
 * or disconnected streams, with what was generated so far. Docs: ai/chat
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
		...(options.activeTools ? { activeTools: options.activeTools } : {}),
		...(options.reasoning ? { reasoning: options.reasoning } : {}),
		toolApproval: options.toolApproval,
		experimental_toolApprovalSecret: options.approvalSecret,
		stopWhen: isStepCount(options.maxSteps),
		maxOutputTokens: options.maxOutputTokens,
		abortSignal: options.abortSignal,
	});

	// A stopped or failed stream never sees `finish`: bill the finished steps, else the estimate.
	let usage: LanguageModelUsage | undefined;
	let stepUsage: ChatUsage | null = null;
	let steps = 0;
	const tapped = result.stream.pipeThrough(
		new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
			transform(part, controller) {
				if (part.type === "finish-step") {
					steps += 1;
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
			const extra = {
				...(options.demo === true ? { demo: true } : {}),
				...(options.capabilities && Object.keys(options.capabilities).length > 0
					? { capabilities: options.capabilities }
					: {}),
			};
			if (part.type === "start") return { model: modelId, ...extra };
			if (part.type === "finish") {
				return {
					model: modelId,
					...extra,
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
					steps,
				});
			} catch (err) {
				log.error("Chat stream onEnd failed", { err });
			}
		},
	});
}
