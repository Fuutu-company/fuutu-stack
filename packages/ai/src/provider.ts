import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { aiConfig } from "./config";
import { AnthropicProvider } from "./providers/anthropic";
import { GoogleProvider } from "./providers/google";
import { MockProvider } from "./providers/mock";
import { NoopProvider } from "./providers/noop";
import { OpenAIProvider } from "./providers/openai";
import { OpenRouterProvider } from "./providers/openrouter";
import type { AIProvider, AIProviderId } from "./types";

const log = createLogger({ scope: "ai:resolve" });

/** `google` also accepts the legacy `GOOGLE_GENERATIVE_AI_API_KEY`. */
function resolveApiKey(provider: AIProviderId): string | undefined {
	if (provider === "google") {
		return env.AI_API_KEY ?? env.GOOGLE_GENERATIVE_AI_API_KEY;
	}
	return env.AI_API_KEY;
}

// A real provider without its key throws at resolve time, never a silent downgrade.
const noopProvider = new NoopProvider();
const mockProvider = new MockProvider();
const openaiProvider = new OpenAIProvider();
const anthropicProvider = new AnthropicProvider();

/** Second line of defence behind the env schema: production needs the E2E flag. */
function getMockProvider(): AIProvider {
	if (env.NODE_ENV === "production" && !env.FUUTU_E2E_MOCK_AI) {
		log.error("AI_PROVIDER=mock in production", { provider: "mock" });
		throw new Error(
			"AI_PROVIDER=mock is for tests and E2E servers only. Set a real provider (or noop) in production.",
		);
	}
	return mockProvider;
}

let googleProvider: GoogleProvider | undefined;
let openrouterProvider: OpenRouterProvider | undefined;

function getGoogleProvider(): AIProvider {
	const apiKey = resolveApiKey("google");
	if (!apiKey) {
		log.error("AI provider configured without API key", {
			provider: "google",
		});
		throw new Error(
			"AI_PROVIDER=google requires AI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY) to be set. Set a key or use AI_PROVIDER=noop to disable AI.",
		);
	}
	if (!googleProvider) {
		googleProvider = new GoogleProvider({
			apiKey,
			model: aiConfig.defaultModelFor("google"),
			devtools: env.NODE_ENV === "development",
			maxOutputTokens: aiConfig.maxOutputTokens,
		});
	}
	return googleProvider;
}

function getOpenRouterProvider(): AIProvider {
	const apiKey = resolveApiKey("openrouter");
	if (!apiKey) {
		log.error("AI provider configured without API key", {
			provider: "openrouter",
		});
		throw new Error(
			"AI_PROVIDER=openrouter requires AI_API_KEY to be set. Set a key or use AI_PROVIDER=noop to disable AI.",
		);
	}
	if (!openrouterProvider) {
		openrouterProvider = new OpenRouterProvider({
			apiKey,
			baseURL: env.AI_BASE_URL,
			model: aiConfig.defaultModelFor("openrouter"),
			devtools: env.NODE_ENV === "development",
			maxOutputTokens: aiConfig.maxOutputTokens,
		});
	}
	return openrouterProvider;
}

export function resolveAIProvider(): AIProvider {
	switch (aiConfig.provider) {
		case "openrouter":
			return getOpenRouterProvider();
		case "google":
			return getGoogleProvider();
		case "openai":
			return openaiProvider;
		case "anthropic":
			return anthropicProvider;
		case "noop":
			return noopProvider;
		case "mock":
			return getMockProvider();
		default:
			throw new Error(`Unknown AI provider: ${aiConfig.provider}`);
	}
}

/** A specific provider by id (tests, explicit overrides). */
export function getAIProvider(id: AIProviderId): AIProvider {
	switch (id) {
		case "openrouter":
			return getOpenRouterProvider();
		case "google":
			return getGoogleProvider();
		case "openai":
			return openaiProvider;
		case "anthropic":
			return anthropicProvider;
		case "noop":
			return noopProvider;
		case "mock":
			return getMockProvider();
		default:
			throw new Error(`Unknown AI provider: ${id}`);
	}
}
