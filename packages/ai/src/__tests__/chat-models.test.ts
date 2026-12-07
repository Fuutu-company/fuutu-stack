import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	env: {
		AI_PROVIDER: "mock" as string,
		AI_API_KEY: "key" as string | undefined,
		AI_BASE_URL: undefined as string | undefined,
		AI_MODEL: undefined as string | undefined,
		NODE_ENV: "test",
		FUUTU_E2E_MOCK_AI: undefined as boolean | undefined,
	},
}));

vi.mock("@fuutu/env/saas", () => ({ env: mocks.env }));
vi.mock("@ai-sdk/devtools", () => ({ devToolsMiddleware: vi.fn(() => ({})) }));
vi.mock("@fuutu/logs", () => ({
	createLogger: () => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
	}),
}));

const { aiConfig, IMAGE_CREDIT_SURCHARGE, SEARCH_CREDIT_SURCHARGE } =
	await import("../config");
const { chatInstructionsFor, resolveChatModel } = await import(
	"../chat-models"
);

const modelId = (resolved: ReturnType<typeof resolveChatModel>) =>
	(resolved?.languageModel() as { modelId: string } | undefined)?.modelId;

describe("chat models and capabilities", () => {
	beforeEach(() => {
		mocks.env.AI_PROVIDER = "mock";
		mocks.env.AI_MODEL = undefined;
		mocks.env.NODE_ENV = "test";
		mocks.env.FUUTU_E2E_MOCK_AI = undefined;
	});

	it("offers several mock models and every capability for real on the mock provider", () => {
		expect(aiConfig.chatModels.map((m) => m.id)).toEqual([
			"mock-fast",
			"mock-reasoning",
			"mock-mini",
		]);
		expect(aiConfig.chatCapabilities.map((c) => c.id)).toEqual([
			"reasoning",
			"search",
			"image",
		]);
		expect(aiConfig.chatCapabilities.every((c) => !c.demo)).toBe(true);
		const resolved = resolveChatModel("mock-reasoning", {
			reasoning: "high",
			search: true,
			image: true,
		});
		expect(resolved?.demo).toBe(false);
		expect(resolved?.reasoning).toBe("high");
		expect(resolved?.capabilities).toEqual({
			reasoning: "high",
			search: true,
			image: true,
		});
		expect(modelId(resolved)).toBe("mock-reasoning");
	});

	it("rejects models and capabilities that are not configured or not supported", () => {
		expect(resolveChatModel("gpt-everything")).toBeNull();
		// mock-mini: no reasoning, no web search, no image tool.
		expect(resolveChatModel("mock-mini", { reasoning: "low" })).toBeNull();
		expect(resolveChatModel("mock-mini", { search: true })).toBeNull();
		expect(resolveChatModel("mock-mini", { image: true })).toBeNull();
		expect(resolveChatModel("mock-mini", {})?.capabilities).toEqual({});
	});

	it("lists cheap OpenRouter models, uses :online for web search and the mock for demo search", () => {
		mocks.env.AI_PROVIDER = "openrouter";
		const ids = aiConfig.chatModels.map((m) => m.id);
		expect(ids[0]).toBe("google/gemini-2.5-flash-lite");
		expect(ids).not.toContain("mock-fast");

		const search = resolveChatModel("openai/gpt-5-nano", {
			search: true,
			reasoning: "low",
		});
		expect(search?.demo).toBe(false);
		expect(modelId(search)).toBe("openai/gpt-5-nano:online");
		expect(search?.reasoning).toBe("low");

		// Images come from the demo image tool; the real model still answers.
		const image = resolveChatModel(undefined, { image: true });
		expect(image?.demo).toBe(true);
		expect(modelId(image)).toBe("google/gemini-2.5-flash-lite");

		mocks.env.AI_PROVIDER = "openai";
		const demoSearch = resolveChatModel(undefined, { search: true });
		expect(demoSearch?.demo).toBe(true);
		expect(modelId(demoSearch)).toBe("demo-search");
	});

	it("charges each capability's surcharge only when it really runs", () => {
		mocks.env.AI_PROVIDER = "openrouter";
		expect(
			resolveChatModel(undefined, { search: true, image: true })?.surcharge,
		).toEqual({ searchPerRequest: SEARCH_CREDIT_SURCHARGE, imagePerImage: 0 });
		expect(resolveChatModel(undefined, {})?.surcharge).toEqual({
			searchPerRequest: 0,
			imagePerImage: 0,
		});
		mocks.env.AI_PROVIDER = "mock";
		expect(resolveChatModel(undefined, { image: true })?.surcharge).toEqual({
			searchPerRequest: 0,
			imagePerImage: IMAGE_CREDIT_SURCHARGE,
		});
		// Demo output costs no provider fee.
		mocks.env.AI_PROVIDER = "openai";
		expect(resolveChatModel(undefined, { search: true })?.surcharge).toEqual({
			searchPerRequest: 0,
			imagePerImage: 0,
		});
	});

	it("puts AI_MODEL first and adds the mock models in development", () => {
		mocks.env.AI_PROVIDER = "openrouter";
		mocks.env.AI_MODEL = "openai/gpt-4o-mini";
		mocks.env.NODE_ENV = "development";
		const ids = aiConfig.chatModels.map((m) => m.id);
		expect(ids[0]).toBe("openai/gpt-4o-mini");
		expect(ids).toContain("mock-fast");
	});

	it("never offers demo capabilities in production", () => {
		mocks.env.AI_PROVIDER = "openrouter";
		mocks.env.NODE_ENV = "production";
		expect(aiConfig.chatCapabilities.map((c) => c.id)).toEqual([
			"reasoning",
			"search",
		]);
		expect(resolveChatModel(undefined, { image: true })).toBeNull();
	});

	it("adds the capability lines to the server-owned instructions", () => {
		expect(chatInstructionsFor({})).toBe(aiConfig.chatInstructions);
		const text = chatInstructionsFor({ search: true, reasoning: "low" });
		expect(text).toContain("Capabilities: reasoning, search.");
		expect(text).toContain("cite every claim");
	});
});
