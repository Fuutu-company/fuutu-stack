import { describe, expect, it, vi } from "vitest";

/**
 * OpenRouter's stable API is Chat Completions. `@ai-sdk/openai`'s default
 * model (`openai(id)`) talks to the OpenAI Responses API, which OpenRouter
 * only offers as a beta — the provider must use `openai.chat(id)`.
 */

const chat = vi.fn((model: string) => ({ modelId: model, api: "chat" }));
const responses = vi.fn((model: string) => ({
	modelId: model,
	api: "responses",
}));

vi.mock("@ai-sdk/devtools", () => ({ devToolsMiddleware: vi.fn(() => ({})) }));
vi.mock("@ai-sdk/openai", () => ({
	createOpenAI: vi.fn(() => Object.assign(responses, { chat })),
}));
vi.mock("@fuutu/logs", () => ({
	createLogger: () => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
	}),
}));

const { OpenRouterProvider } = await import("../providers/openrouter");

describe("OpenRouterProvider", () => {
	it("uses the Chat Completions API for every model", () => {
		const provider = new OpenRouterProvider({
			apiKey: "test",
			model: "google/gemini-2.5-flash-lite",
		});
		expect(provider.languageModel()).toMatchObject({ api: "chat" });
		expect(provider.languageModel("openai/gpt-5-nano:online")).toMatchObject({
			modelId: "openai/gpt-5-nano:online",
			api: "chat",
		});
		expect(responses).not.toHaveBeenCalled();
	});
});
