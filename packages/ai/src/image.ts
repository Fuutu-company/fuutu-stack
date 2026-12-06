import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { ImageModel } from "ai";
import { type ImageProviderId, imageConfig } from "./image-config";
import { mockImage } from "./providers/mock";

export {
	DEFAULT_IMAGE_MODELS,
	type ImageConfig,
	imageConfig,
} from "./image-config";

const log = createLogger({ scope: "ai:image" });

/**
 * The image key: `AI_IMAGE_API_KEY`, else the chat key — but only when the
 * image provider is the chat provider. A key never goes to another vendor.
 */
function imageApiKey(provider: ImageProviderId): string | undefined {
	if (env.AI_IMAGE_API_KEY) return env.AI_IMAGE_API_KEY;
	if (env.AI_PROVIDER !== provider) return undefined;
	return provider === "google"
		? (env.AI_API_KEY ?? env.GOOGLE_GENERATIVE_AI_API_KEY)
		: env.AI_API_KEY;
}

function requireKey(provider: ImageProviderId): string {
	const apiKey = imageApiKey(provider);
	if (!apiKey) {
		log.error("Image provider configured without API key", { provider });
		throw new Error(
			`AI_IMAGE_PROVIDER=${provider} requires AI_IMAGE_API_KEY (or AI_API_KEY with AI_PROVIDER=${provider}).`,
		);
	}
	return apiKey;
}

/** The demo painter as an AI SDK image model: an SVG scene from the prompt. */
function mockImageModel(modelId: string): ImageModel {
	return {
		specificationVersion: "v4",
		provider: "fuutu-mock",
		modelId,
		maxImagesPerCall: 1,
		doGenerate: async ({ prompt }) => ({
			images: [mockImage(prompt ?? "").base64],
			warnings: [],
			response: { timestamp: new Date(), modelId, headers: undefined },
		}),
	};
}

/**
 * The configured image model, or null when image generation is off.
 * Throws on a misconfiguration (missing key, the demo painter in
 * production) — like the chat provider resolver.
 */
export function resolveImageModel(): ImageModel | null {
	const config = imageConfig();
	if (!config) return null;
	switch (config.provider) {
		case "openrouter":
			return createOpenRouter({
				apiKey: requireKey("openrouter"),
				// The chat's gateway URL applies only to the same vendor.
				...(env.AI_PROVIDER === "openrouter" && env.AI_BASE_URL
					? { baseURL: env.AI_BASE_URL }
					: {}),
			}).imageModel(config.model);
		case "google":
			return createGoogleGenerativeAI({ apiKey: requireKey("google") }).image(
				config.model,
			);
		case "mock":
			if (env.NODE_ENV === "production" && !env.FUUTU_E2E_MOCK_AI) {
				log.error("AI_IMAGE_PROVIDER=mock in production", { provider: "mock" });
				throw new Error(
					"The demo image painter is for tests and E2E servers only. Set AI_IMAGE_PROVIDER in production.",
				);
			}
			return mockImageModel(config.model);
		default:
			throw new Error(`Unknown image provider: ${config.provider}`);
	}
}
