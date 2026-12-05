import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Review P4: no demo-only AI capability (scripted mock search, the demo
 * image painter, the mock models) can be switched on in a production
 * configuration — whatever chat and image provider the app sets. Only the
 * E2E servers (FUUTU_E2E_MOCK_AI=1) may run them in a production build;
 * @fuutu/env refuses AI_PROVIDER / AI_IMAGE_PROVIDER "mock" without it.
 */

const mocks = vi.hoisted(() => ({
	env: {
		AI_PROVIDER: "openrouter" as string,
		AI_API_KEY: "key" as string | undefined,
		AI_BASE_URL: undefined as string | undefined,
		AI_MODEL: undefined as string | undefined,
		AI_IMAGE_PROVIDER: undefined as string | undefined,
		AI_IMAGE_MODEL: undefined as string | undefined,
		AI_IMAGE_API_KEY: undefined as string | undefined,
		GOOGLE_GENERATIVE_AI_API_KEY: "g-key" as string | undefined,
		NODE_ENV: "production",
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

const { aiConfig } = await import("../config");
const { resolveChatModel } = await import("../chat-models");

const CHAT_PROVIDERS = ["openrouter", "google", "openai", "anthropic", "noop"];
// "mock" included: even if the env check were bypassed, nothing demo shows.
const IMAGE_PROVIDERS = [undefined, "openrouter", "google", "mock"];
const REQUESTS = [{}, { search: true }, { image: true }] as const;

describe("production AI configuration offers no demo capability", () => {
	beforeEach(() => {
		mocks.env.NODE_ENV = "production";
		mocks.env.FUUTU_E2E_MOCK_AI = undefined;
		mocks.env.AI_MODEL = undefined;
	});

	for (const provider of CHAT_PROVIDERS) {
		for (const imageProvider of IMAGE_PROVIDERS) {
			it(`${provider} chat, image ${imageProvider ?? "unset"}`, () => {
				mocks.env.AI_PROVIDER = provider;
				mocks.env.AI_IMAGE_PROVIDER = imageProvider;
				expect(aiConfig.chatCapabilities.filter((c) => c.demo)).toEqual([]);
				expect(
					aiConfig.chatModels.filter((m) => m.provider === "mock"),
				).toEqual([]);
				for (const model of aiConfig.chatModels) {
					for (const request of REQUESTS) {
						expect(resolveChatModel(model.id, request)?.demo ?? false).toBe(
							false,
						);
					}
				}
				// A mock model id cannot be asked for either.
				expect(resolveChatModel("mock-fast")).toBeNull();
			});
		}
	}
});
