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

export type ScriptedPrompt = StreamOptions["prompt"];

/** Full call options, for tests. */
export type ScriptedCall = StreamOptions;

/** Answered in order. */
export interface ScriptedReply {
	parts: Array<
		| { type: "reasoning"; text: string }
		| { type: "text"; text: string }
		| { type: "tool-call"; toolName: string; input: unknown }
		| { type: "source"; url: string; title: string }
		/** E.g. an image (base64). */
		| { type: "file"; mediaType: string; base64: string }
		| { type: "error"; message: string }
	>;
	/** Default 15ms. */
	chunkDelayMs?: number;
}

const CHARS_PER_TOKEN = 4;

/** Word-sized deltas, like a real model stream. */
function deltas(text: string): string[] {
	return text.match(/\S+\s*|\s+/g) ?? [];
}

function promptChars(prompt: ScriptedPrompt): number {
	return JSON.stringify(prompt).length;
}

/** Scripted AI SDK model (mock/noop providers, tests); reports usage as chars / 4 so metering works end to end. */
export function createScriptedModel(
	modelId: string,
	script: (prompt: ScriptedPrompt, call: ScriptedCall) => ScriptedReply,
): LanguageModel {
	return new MockLanguageModelV4({
		provider: "fuutu-scripted",
		modelId,
		doStream: async (options: StreamOptions) => {
			const reply = script(options.prompt, options);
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
				} else if (part.type === "source") {
					chunks.push({
						type: "source",
						sourceType: "url",
						id: `source-${index}`,
						url: part.url,
						title: part.title,
					});
				} else if (part.type === "file") {
					chunks.push({
						type: "file",
						mediaType: part.mediaType,
						data: { type: "data", data: part.base64 },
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
