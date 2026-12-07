import { devToolsMiddleware } from "@ai-sdk/devtools";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createLogger } from "@fuutu/logs";
import type { LanguageModel, ModelMessage } from "ai";
import { generateText, streamText, wrapLanguageModel } from "ai";
import { DEFAULT_MAX_OUTPUT_TOKENS } from "../limits";
import type {
	AIChatOptions,
	AIChatResponse,
	AIMessage,
	AIProvider,
} from "../types";

export interface GoogleProviderOptions {
	apiKey?: string;
	model?: string;
	/** AI SDK devtools middleware. Default false. */
	devtools?: boolean;
	/** Reply cap when a call sets no `maxTokens`. Default 1024. */
	maxOutputTokens?: number;
}

/** Functional, non-default. Reads no `env`, so tests can construct it. */
export class GoogleProvider implements AIProvider {
	readonly id = "google";

	private readonly model: LanguageModel;

	private readonly defaultModelId: string;

	private readonly createModel: (modelId: string) => LanguageModel;

	private readonly maxOutputTokens: number;

	private readonly log = createLogger({ scope: "ai:google" });

	constructor(options: GoogleProviderOptions = {}) {
		this.maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
		const google = createGoogleGenerativeAI(
			options.apiKey ? { apiKey: options.apiKey } : {},
		);
		const devtools = options.devtools === true;
		this.createModel = (modelId: string) => {
			const baseModel = google(modelId);
			return devtools
				? wrapLanguageModel({
						model: baseModel,
						middleware: devToolsMiddleware(),
					})
				: baseModel;
		};
		this.defaultModelId = options.model ?? "gemini-2.0-flash";
		this.model = this.createModel(this.defaultModelId);
	}

	languageModel(modelId?: string): LanguageModel {
		return !modelId || modelId === this.defaultModelId
			? this.model
			: this.createModel(modelId);
	}

	async chat(
		messages: AIMessage[],
		options?: AIChatOptions,
	): Promise<AIChatResponse> {
		try {
			const result = await generateText({
				model: this.model,
				messages: messages.map((m) => ({
					role: m.role,
					content: m.content,
				})) as ModelMessage[],
				temperature: options?.temperature,
				maxOutputTokens: options?.maxTokens ?? this.maxOutputTokens,
			});
			return {
				content: result.text,
				role: "assistant",
			};
		} catch (error) {
			this.log.error("chat() failed", { err: error });
			throw error;
		}
	}

	async stream(
		messages: AIMessage[],
		options?: AIChatOptions,
	): Promise<ReadableStream<Uint8Array>> {
		try {
			const result = streamText({
				model: this.model,
				messages: messages.map((m) => ({
					role: m.role,
					content: m.content,
				})) as ModelMessage[],
				temperature: options?.temperature,
				maxOutputTokens: options?.maxTokens ?? this.maxOutputTokens,
			});
			// Plain UTF-8 text, not SSE UI-message frames.
			const response = result.toTextStreamResponse();
			return (
				response.body ??
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.close();
					},
				})
			);
		} catch (error) {
			this.log.error("stream() failed", { err: error });
			throw error;
		}
	}
}
