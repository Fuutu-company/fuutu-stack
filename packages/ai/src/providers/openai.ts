import type { LanguageModel } from "ai";
import type {
	AIChatOptions,
	AIChatResponse,
	AIMessage,
	AIProvider,
} from "../types";

/** Skeleton that throws on every call; port the logic from `OpenRouterProvider` to activate. */
export class OpenAIProvider implements AIProvider {
	readonly id = "openai";

	languageModel(_modelId?: string): LanguageModel {
		throw new Error(
			"OpenAI provider not implemented. Set AI_PROVIDER=openrouter to use the active provider.",
		);
	}

	async chat(
		_messages: AIMessage[],
		_options?: AIChatOptions,
	): Promise<AIChatResponse> {
		throw new Error(
			"OpenAI provider not implemented. Set AI_PROVIDER=openrouter to use the active provider.",
		);
	}

	async stream(
		_messages: AIMessage[],
		_options?: AIChatOptions,
	): Promise<ReadableStream<Uint8Array>> {
		throw new Error(
			"OpenAI provider not implemented. Set AI_PROVIDER=openrouter to use the active provider.",
		);
	}
}
