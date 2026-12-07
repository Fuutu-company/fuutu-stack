import { env } from "@fuutu/env/saas";

/** Add a provider: a case in `resolveImageModel`, its id here and in `AI_IMAGE_PROVIDER`, a default model. */
export type ImageProviderId = "openrouter" | "google" | "mock";

/** Used when `AI_IMAGE_MODEL` is unset. */
export const DEFAULT_IMAGE_MODELS: Record<ImageProviderId, string> = {
	openrouter: "google/gemini-3.1-flash-lite-image",
	google: "gemini-2.5-flash-image",
	mock: "mock-image",
};

/** Null = off. */
export type ImageConfig = {
	provider: ImageProviderId;
	model: string;
	/** The demo painter: marked "Demo", never billed. */
	demo: boolean;
};

/** Off in production until `AI_IMAGE_PROVIDER` is set; elsewhere the demo painter stands in. */
export function imageConfig(): ImageConfig | null {
	const configured = env.AI_IMAGE_PROVIDER as ImageProviderId | undefined;
	const production = env.NODE_ENV === "production" && !env.FUUTU_E2E_MOCK_AI;
	const provider = configured ?? (production ? undefined : "mock");
	if (!provider) return null;
	return {
		provider,
		model: env.AI_IMAGE_MODEL ?? DEFAULT_IMAGE_MODELS[provider],
		// All-mock setups (tests, E2E) label nothing as demo.
		demo: provider === "mock" && env.AI_PROVIDER !== "mock",
	};
}
