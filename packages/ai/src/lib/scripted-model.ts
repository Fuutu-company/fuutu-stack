import type { LanguageModel } from "ai";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

type StreamOptions = Parameters<MockLanguageModelV4["doStream"]>[0];
type StreamPart =
	Awaited<
		ReturnType<MockLanguageModelV4["doStream"]>
	>["stream"] extends ReadableStream<infer P>
		? P
		: never;

/** The prompt a model call receives (system, user, assistant and tool messages). */
export type ScriptedPrompt = StreamOptions["prompt"];

/** What one scripted model call answers, in order. */
export interface ScriptedReply {
	parts: Array<
		| { type: "reasoning"; text: string }
		| { type: "text"; text: string }
		| { type: "tool-call"; toolName: string; input: unknown }
		| { type: "error"; message: string }
	>;
	/** Delay between streamed chunks. Default 15ms. */
	chunkDelayMs?: number;
}

const CHARS_PER_TOKEN = 4;

/** Splits text into word-sized deltas so the stream looks like a model's. */
function deltas(text: string): string[] {
	return text.match(/\S+\s*|\s+/g) ?? [];
}

function promptChars(prompt: ScriptedPrompt): number {
	return JSON.stringify(prompt).length;
}

/**
 * An AI SDK language model that answers from a script instead of a
 * provider — for the `mock` and `noop` providers, tests and demos. It
 * streams reasoning, text, tool calls and errors exactly like a real
 * model and reports usage (characters / 4) so metering works end to end.
 */
export function createScriptedModel(
	modelId: string,
	script: (prompt: ScriptedPrompt) => ScriptedReply,
): LanguageModel {
	return new MockLanguageModelV4({
		provider: "fuutu-scripted",
		modelId,
		doStream: async (options: StreamOptions) => {
			const reply = script(options.prompt);
			const chunks: StreamPart[] = [{ type: "stream-start", warnings: [] }];
			let outputChars = 0;
			let toolCalls = 0;
			reply.parts.forEach((part, index) => {
				const id = `${part.type}-${index}`;
				if (part.type === "reasoning" || part.type === "text") {
					outputChars += part.text.length;
					chunks.push({ type: `${part.type}-start`, id });
					for (const delta of deltas(part.text)) {
						chunks.push({ type: `${part.type}-delta`, id, delta });
					}
					chunks.push({ type: `${part.type}-end`, id });
				} else if (part.type === "tool-call") {
					toolCalls += 1;
					const input = JSON.stringify(part.input);
					outputChars += input.length;
					chunks.push({
						type: "tool-call",
						toolCallId: `call-${Date.now().toString(36)}-${index}`,
						toolName: part.toolName,
						input,
					});
				} else {
					chunks.push({ type: "error", error: new Error(part.message) });
				}
			});
			chunks.push({
				type: "finish",
				finishReason: {
					unified: toolCalls > 0 ? "tool-calls" : "stop",
					raw: undefined,
				},
				usage: {
					inputTokens: {
						total: Math.ceil(promptChars(options.prompt) / CHARS_PER_TOKEN),
						noCache: undefined,
						cacheRead: undefined,
						cacheWrite: undefined,
					},
					outputTokens: {
						total: Math.ceil(outputChars / CHARS_PER_TOKEN),
						text: undefined,
						reasoning: undefined,
					},
				},
			});
			return {
				stream: simulateReadableStream({
					chunks,
					chunkDelayInMs: reply.chunkDelayMs ?? 15,
				}),
			};
		},
	});
}
