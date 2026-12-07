import type { LanguageModel } from "ai";
import { createScriptedModel } from "../lib/scripted-model";
import type {
	AIChatOptions,
	AIChatResponse,
	AIMessage,
	AIProvider,
} from "../types";

/** Empty replies, never throws: disables AI without credentials. */
export class NoopProvider implements AIProvider {
	readonly id = "noop";

	languageModel(_modelId?: string): LanguageModel {
		return createScriptedModel("noop", () => ({ parts: [] }));
	}

	async chat(
		_messages: AIMessage[],
		_options?: AIChatOptions,
	): Promise<AIChatResponse> {
		return {
			content: "",
			role: "assistant",
		};
	}

	async stream(
		_messages: AIMessage[],
		_options?: AIChatOptions,
	): Promise<ReadableStream<Uint8Array>> {
		return new ReadableStream<Uint8Array>({
			start(controller) {
				controller.close();
			},
		});
	}
}
