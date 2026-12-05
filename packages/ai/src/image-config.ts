import { env } from "@fuutu/env/saas";

/**
 * Image providers: each returns an AI SDK `ImageModel`, so the caller
 * (`generateImage`) is the same for every vendor. Add one: a case in
 * `resolveImageModel` that returns its SDK's image model (e.g.
 * `createOpenAI({ apiKey }).image("gpt-image-1")`), its id here and in
 * the `AI_IMAGE_PROVIDER` env enum, a default model below.
 */
export type ImageProviderId = "openrouter" | "google" | "mock";

/** Default image model per provider when `AI_IMAGE_MODEL` is unset. */
export const DEFAULT_IMAGE_MODELS: Record<ImageProviderId, string> = {
	// Cheapest image output on OpenRouter (2026-12): ≈ $0.04 per image.
	openrouter: "google/gemini-3.1-flash-lite-image",
	google: "gemini-2.5-flash-image",
	mock: "mock-image",
};

/** The image generation the chat's image tool uses; null = off. */
export type ImageConfig = {
	provider: ImageProviderId;
	model: string;
	/** The demo painter, not a real image model — marked "Demo", never billed. */
	demo: boolean;
};

/**
 * Image generation from env: `AI_IMAGE_PROVIDER` (+ `AI_IMAGE_MODEL`). Off
 * in production until it is set; elsewhere the demo painter stands in so
 * the toggle can be tried without a key.
 */
export function imageConfig(): ImageConfig | null {
	const configured = env.AI_IMAGE_PROVIDER as ImageProviderId | undefined;
	const production = env.NODE_ENV === "production" && !env.FUUTU_E2E_MOCK_AI;
	const provider = configured ?? (production ? undefined : "mock");
	if (!provider) return null;
	return {
		provider,
		model: env.AI_IMAGE_MODEL ?? DEFAULT_IMAGE_MODELS[provider],
		// On the all-mock setup (tests, E2E) nothing is labelled demo.
		demo: provider === "mock" && env.AI_PROVIDER !== "mock",
	};
}
