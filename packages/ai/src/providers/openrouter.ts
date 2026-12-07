import { devToolsMiddleware } from "@ai-sdk/devtools";
import { createOpenAI } from "@ai-sdk/openai";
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

export interface OpenRouterProviderOptions {
	apiKey?: string;
	baseURL?: string;
	model?: string;
	/** AI SDK devtools middleware. Default false. */
	devtools?: boolean;
	/** Reply cap when a call sets no `maxTokens`. Default 1024. */
	maxOutputTokens?: number;
}

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_MODEL = "openai/gpt-4o-mini";

/**
 * OpenAI-compatible gateway (`@ai-sdk/openai` with a custom `baseURL`, override
 * via `AI_BASE_URL`); vendor-prefixed model ids. Reads no `env`, so tests can
 * construct it. Docs: ai/openrouter-google
 */
export class OpenRouterProvider implements AIProvider {
	readonly id = "openrouter";

	private readonly model: LanguageModel;

	private readonly defaultModelId: string;

	private readonly createModel: (modelId: string) => LanguageModel;

	private readonly maxOutputTokens: number;

	private readonly log = createLogger({ scope: "ai:openrouter" });

	constructor(options: OpenRouterProviderOptions = {}) {
		this.maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
		const openai = createOpenAI({
			apiKey: options.apiKey,
			baseURL: options.baseURL ?? DEFAULT_BASE_URL,
		});
		const devtools = options.devtools === true;
		this.createModel = (modelId: string) => {
			// Chat Completions: OpenRouter offers the Responses API only as a beta.
			const baseModel = openai.chat(modelId);
			return devtools
				? wrapLanguageModel({
						model: baseModel,
						middleware: devToolsMiddleware(),
					})
				: baseModel;
		};
		this.defaultModelId = options.model ?? DEFAULT_MODEL;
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
