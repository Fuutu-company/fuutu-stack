/** Unimplemented providers ship as skeletons that throw, so a misconfigured deploy fails loudly. */

import type { LanguageModel } from "ai";

export interface AIProvider {
	readonly id: string;
	/** The chat needs the model (tools, reasoning, attachments), not raw text. */
	languageModel(modelId?: string): LanguageModel;
	chat(messages: AIMessage[], options?: AIChatOptions): Promise<AIChatResponse>;
	/** Raw UTF-8 text chunks, not SSE/UI-message frames. */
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
