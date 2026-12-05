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
	/** Whether to apply the AI SDK devtools middleware. Defaults to false. */
	devtools?: boolean;
	/** Reply cap when a call sets no `maxTokens`. Default 1024. */
	maxOutputTokens?: number;
}

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_MODEL = "openai/gpt-4o-mini";

/**
 * OpenRouter provider — v1 active default.
 *
 * OpenRouter is an OpenAI-compatible gateway that routes to many model
 * vendors (OpenAI, Anthropic, Google, Meta, …) behind a single API key.
 * We reuse `@ai-sdk/openai` with a custom `baseURL` pointing at
 * `https://openrouter.ai/api/v1` (overridable via `AI_BASE_URL` for
 * self-hosted/proxy setups). Model ids are vendor-prefixed
 * (e.g. `openai/gpt-4o-mini`, `anthropic/claude-3.5-sonnet`).
 *
 * The devtools middleware is applied only when `devtools: true` is passed
 * (the resolver sets this in development) to surface stream events in the
 * AI SDK devtools UI. The constructor does not access `env` directly so
 * it can be instantiated in tests without full env validation.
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
			// Chat Completions — OpenRouter's stable API (`openai(id)` would
			// use the Responses API, which OpenRouter only offers as a beta).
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
				// AIMessage is a simplified {role, content} shape; cast to
				// ModelMessage (the SDK's discriminated union) since the
				// mapped objects are structurally compatible.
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
				// AIMessage is a simplified {role, content} shape; cast to
				// ModelMessage (the SDK's discriminated union) since the
				// mapped objects are structurally compatible.
				messages: messages.map((m) => ({
					role: m.role,
					content: m.content,
				})) as ModelMessage[],
				temperature: options?.temperature,
				maxOutputTokens: options?.maxTokens ?? this.maxOutputTokens,
			});
			// Plain UTF-8 text chunks (not SSE UI-message frames) — the API
			// accumulates the raw text for persistence and the client renders
			// it directly as text/plain.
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
