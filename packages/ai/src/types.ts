/**
 * @fuutu/ai — provider-agnostic AI interface.
 *
 * Every provider implements `AIProvider`. One provider is active per deploy
 * (selected via `aiConfig.provider`); unimplemented providers ship as skeletons
 * that throw on call so a misconfigured deploy fails loudly.
 */

import type { LanguageModel } from "ai";

export interface AIProvider {
	readonly id: string;
	/**
	 * The AI SDK language model for `modelId` (default: the provider's
	 * configured model). The chat streams UI messages through this —
	 * tools, reasoning and attachments need the model, not raw text.
	 */
	languageModel(modelId?: string): LanguageModel;
	chat(messages: AIMessage[], options?: AIChatOptions): Promise<AIChatResponse>;
	/**
	 * Streams the completion as raw UTF-8 text chunks (not SSE/UI-message
	 * frames) — consumers decode and render the bytes directly.
	 */
	stream(
		messages: AIMessage[],
		options?: AIChatOptions,
	): Promise<ReadableStream<Uint8Array>>;
}

export interface AIMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

export interface AIChatOptions {
	temperature?: number;
	maxTokens?: number;
}

export interface AIChatResponse {
	content: string;
	role: "assistant";
}

export type AIProviderId =
	| "openrouter"
	| "google"
	| "openai"
	| "anthropic"
	| "mock"
	| "noop";
