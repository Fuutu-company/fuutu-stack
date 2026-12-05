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

const { aiConfig, SEARCH_CREDIT_SURCHARGE } = await import("../config");
const { chatInstructionsFor, resolveChatModel } = await import(
	"../chat-models"
);

const modelId = (resolved: ReturnType<typeof resolveChatModel>) =>
	(resolved?.languageModel() as { modelId: string } | undefined)?.modelId;

describe("chat models and modes", () => {
	beforeEach(() => {
		mocks.env.AI_PROVIDER = "mock";
		mocks.env.AI_MODEL = undefined;
		mocks.env.NODE_ENV = "test";
		mocks.env.FUUTU_E2E_MOCK_AI = undefined;
	});

	it("offers several mock models and every mode for real on the mock provider", () => {
		expect(aiConfig.chatModels.map((m) => m.id)).toEqual([
			"mock-fast",
			"mock-reasoning",
			"mock-mini",
		]);
		expect(aiConfig.chatModes.every((m) => !m.demo)).toBe(true);
		const resolved = resolveChatModel("mock-reasoning", "image");
		expect(resolved?.demo).toBe(false);
		expect(modelId(resolved)).toBe("mock-reasoning");
	});

	it("rejects models and modes that are not configured", () => {
		expect(resolveChatModel("gpt-everything")).toBeNull();
		expect(resolveChatModel(undefined, "video" as never)).toBeNull();
	});

	it("lists cheap OpenRouter models, uses :online for web search and the mock for demo modes", () => {
		mocks.env.AI_PROVIDER = "openrouter";
		const ids = aiConfig.chatModels.map((m) => m.id);
		expect(ids[0]).toBe("google/gemini-2.5-flash-lite");
		expect(ids).not.toContain("mock-fast");

		const search = resolveChatModel("openai/gpt-5-nano", "search");
		expect(search?.demo).toBe(false);
		expect(modelId(search)).toBe("openai/gpt-5-nano:online");

		const image = resolveChatModel(undefined, "image");
		expect(image?.demo).toBe(true);
		expect(modelId(image)).toBe("demo-image");
	});

	it("charges web search's credit surcharge only when the search really runs", () => {
		mocks.env.AI_PROVIDER = "openrouter";
		expect(resolveChatModel(undefined, "search")?.creditSurcharge).toBe(
			SEARCH_CREDIT_SURCHARGE,
		);
		expect(resolveChatModel(undefined, "chat")?.creditSurcharge).toBe(0);
		// Demo output costs no provider fee.
		mocks.env.AI_PROVIDER = "openai";
		const demo = resolveChatModel(undefined, "search");
		expect(demo?.demo).toBe(true);
		expect(demo?.creditSurcharge).toBe(0);
		expect(SEARCH_CREDIT_SURCHARGE).toBeGreaterThan(0);
	});

	it("puts AI_MODEL first and adds the mock models in development", () => {
		mocks.env.AI_PROVIDER = "openrouter";
		mocks.env.AI_MODEL = "openai/gpt-4o-mini";
		mocks.env.NODE_ENV = "development";
		const ids = aiConfig.chatModels.map((m) => m.id);
		expect(ids[0]).toBe("openai/gpt-4o-mini");
		expect(ids).toContain("mock-fast");
	});

	it("never offers demo modes in production", () => {
		mocks.env.AI_PROVIDER = "openrouter";
		mocks.env.NODE_ENV = "production";
		expect(aiConfig.chatModes.map((m) => m.id)).toEqual([
			"chat",
			"reasoning",
			"search",
		]);
		expect(resolveChatModel(undefined, "image")).toBeNull();
	});

	it("adds the mode line to the server-owned instructions", () => {
		expect(chatInstructionsFor("chat")).toBe(aiConfig.chatInstructions);
		expect(chatInstructionsFor("search")).toContain("Chat mode: search.");
	});
});
