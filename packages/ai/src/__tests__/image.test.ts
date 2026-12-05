import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	env: {
		AI_PROVIDER: "openrouter" as string,
		AI_API_KEY: "chat-key" as string | undefined,
		AI_BASE_URL: undefined as string | undefined,
		AI_MODEL: undefined as string | undefined,
		AI_IMAGE_PROVIDER: undefined as string | undefined,
		AI_IMAGE_MODEL: undefined as string | undefined,
		AI_IMAGE_API_KEY: undefined as string | undefined,
		GOOGLE_GENERATIVE_AI_API_KEY: undefined as string | undefined,
		NODE_ENV: "test",
		FUUTU_E2E_MOCK_AI: undefined as boolean | undefined,
	},
	openrouterKeys: [] as Array<string | undefined>,
	googleKeys: [] as Array<string | undefined>,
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
// The vendor SDKs: record the key, return a model that names itself.
vi.mock("@openrouter/ai-sdk-provider", () => ({
	createOpenRouter: (options: { apiKey?: string }) => {
		mocks.openrouterKeys.push(options.apiKey);
		return {
			imageModel: (modelId: string) => ({ provider: "openrouter", modelId }),
		};
	},
}));
vi.mock("@ai-sdk/google", async (importOriginal) => ({
	...(await importOriginal<typeof import("@ai-sdk/google")>()),
	createGoogleGenerativeAI: (options: { apiKey?: string }) => {
		mocks.googleKeys.push(options.apiKey);
		return {
			image: (modelId: string) => ({ provider: "google", modelId }),
		};
	},
}));

const { aiConfig, IMAGE_CREDIT_SURCHARGE } = await import("../config");
const { resolveImageModel, DEFAULT_IMAGE_MODELS } = await import("../image");
const { generateChatImage } = await import("../chat/image");
const { resolveChatModel } = await import("../chat-models");

const modelOf = (model: unknown) =>
	model as { provider: string; modelId: string } | null;

describe("image generation config and resolver", () => {
	beforeEach(() => {
		Object.assign(mocks.env, {
			AI_PROVIDER: "openrouter",
			AI_API_KEY: "chat-key",
			AI_IMAGE_PROVIDER: undefined,
			AI_IMAGE_MODEL: undefined,
			AI_IMAGE_API_KEY: undefined,
			GOOGLE_GENERATIVE_AI_API_KEY: undefined,
			NODE_ENV: "test",
			FUUTU_E2E_MOCK_AI: undefined,
		});
		mocks.openrouterKeys.length = 0;
		mocks.googleKeys.length = 0;
	});

	it("is off in production unless an image provider is set", () => {
		mocks.env.NODE_ENV = "production";
		expect(aiConfig.image).toBeNull();
		expect(resolveImageModel()).toBeNull();
		expect(aiConfig.chatCapabilities.map((c) => c.id)).not.toContain("image");
	});

	it("uses the demo painter outside production when none is set", () => {
		expect(aiConfig.image).toEqual({
			provider: "mock",
			model: DEFAULT_IMAGE_MODELS.mock,
			demo: true,
		});
		const image = aiConfig.chatCapabilities.find((c) => c.id === "image");
		expect(image?.demo).toBe(true);
		// Demo output costs no provider fee.
		expect(resolveChatModel(undefined, { image: true })?.surcharge).toEqual({
			searchPerRequest: 0,
			imagePerImage: 0,
		});
	});

	it("never runs the demo painter in production", () => {
		mocks.env.NODE_ENV = "production";
		mocks.env.AI_IMAGE_PROVIDER = "mock";
		expect(() => resolveImageModel()).toThrow(/tests and E2E/);
	});

	it("resolves a real provider from config, with the chat key only for the same vendor", () => {
		mocks.env.AI_IMAGE_PROVIDER = "openrouter";
		expect(aiConfig.image).toEqual({
			provider: "openrouter",
			model: DEFAULT_IMAGE_MODELS.openrouter,
			demo: false,
		});
		expect(modelOf(resolveImageModel())).toEqual({
			provider: "openrouter",
			modelId: DEFAULT_IMAGE_MODELS.openrouter,
		});
		expect(mocks.openrouterKeys.at(-1)).toBe("chat-key");

		// The toggle is real now and billed per image.
		const image = aiConfig.chatCapabilities.find((c) => c.id === "image");
		expect(image?.demo).toBe(false);
		expect(resolveChatModel(undefined, { image: true })?.surcharge).toEqual({
			searchPerRequest: 0,
			imagePerImage: IMAGE_CREDIT_SURCHARGE,
		});
		mocks.env.NODE_ENV = "production";
		expect(aiConfig.chatCapabilities.map((c) => c.id)).toContain("image");
	});

	it("never sends the chat key to another vendor", () => {
		mocks.env.AI_IMAGE_PROVIDER = "google";
		expect(() => resolveImageModel()).toThrow(/AI_IMAGE_API_KEY/);
		mocks.env.AI_IMAGE_API_KEY = "image-key";
		mocks.env.AI_IMAGE_MODEL = "gemini-2.5-flash-image";
		expect(modelOf(resolveImageModel())).toEqual({
			provider: "google",
			modelId: "gemini-2.5-flash-image",
		});
		expect(mocks.googleKeys.at(-1)).toBe("image-key");
	});
});

describe("generateChatImage", () => {
	beforeEach(() => {
		Object.assign(mocks.env, {
			AI_PROVIDER: "mock",
			AI_IMAGE_PROVIDER: undefined,
			NODE_ENV: "test",
		});
	});

	it("returns the configured model's image as a data URL", async () => {
		const image = await generateChatImage("A lake at sunset");
		expect(image.mediaType).toBe("image/svg+xml");
		expect(image.url).toMatch(/^data:image\/svg\+xml;base64,/);
	});

	it("refuses an image over the size cap and when nothing is configured", async () => {
		const cap = aiConfig.chatMaxImageBytes;
		aiConfig.chatMaxImageBytes = 10;
		try {
			await expect(generateChatImage("A lake")).rejects.toThrow(/too large/);
		} finally {
			aiConfig.chatMaxImageBytes = cap;
		}
		mocks.env.NODE_ENV = "production";
		mocks.env.FUUTU_E2E_MOCK_AI = undefined;
		mocks.env.AI_PROVIDER = "openrouter";
		await expect(generateChatImage("A lake")).rejects.toThrow(/not configured/);
	});
});

describe("@fuutu/ai entry", () => {
	it("exports the image resolver for app code", async () => {
		const entry = await import("../index");
		expect(entry.resolveImageModel).toBe(resolveImageModel);
	});
});
