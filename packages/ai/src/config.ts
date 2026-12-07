import { env } from "@fuutu/env/saas";
import { type ImageConfig, imageConfig } from "./image-config";
import { DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_MAX_PROMPT_CHARS } from "./limits";
import type { AIProviderId } from "./types";

/** Model ids differ per provider: OpenRouter is vendor-prefixed, the others are bare. */
const DEFAULT_MODELS: Record<AIProviderId, string> = {
	openrouter: "openai/gpt-4o-mini",
	google: "gemini-2.0-flash",
	openai: "gpt-4o-mini",
	anthropic: "claude-haiku-4-5",
	mock: "mock",
	noop: "noop",
};

/** A model the chat offers in its model selector. */
export interface ChatModelOption {
	/** Unique in the list, e.g. `openai/gpt-5-nano` on OpenRouter. */
	id: string;
	label: string;
	/** Accepts image and PDF attachments. */
	attachments?: boolean;
	/** Default: the active provider. */
	provider?: AIProviderId;
	/** Tokens; drives the usage ring in the composer. */
	contextWindow?: number;
	/** Enables the Reasoning toggle in the composer. */
	reasoning?: boolean;
	/** Default true; the provider decides. */
	webSearch?: boolean;
	/** Default true; needs tool calling. */
	imageGeneration?: boolean;
}

/** Composer toggles; they can be combined. */
export type ChatCapabilityId = "reasoning" | "search" | "image";

export type ReasoningEffort = "low" | "medium" | "high";

export interface ChatCapabilityOption {
	id: ChatCapabilityId;
	/** The provider cannot do this for real: scripted demo output, marked "Demo" in the UI. */
	demo?: boolean;
	/** Flat `ai_tokens` credits per use for non-token provider fees; not charged for demo output. */
	creditSurcharge?: number;
}

/**
 * About $0.02 (OpenRouter web plugin, 5 results) at the kit's top-up price of
 * $10 per 100 000 credits. Match it to your provider and credit price.
 */
export const SEARCH_CREDIT_SURCHARGE = 200;

/** About $0.04 per image at the same top-up price. */
export const IMAGE_CREDIT_SURCHARGE = 400;

/** Cheap OpenRouter models with tool calling. The first one is the default. */
const OPENROUTER_CHAT_MODELS: ChatModelOption[] = [
	{
		id: "google/gemini-2.5-flash-lite",
		label: "Gemini 2.5 Flash Lite",
		attachments: true,
		contextWindow: 1_048_576,
		reasoning: true,
	},
	{
		id: "openai/gpt-5-nano",
		label: "GPT-5 nano",
		attachments: true,
		contextWindow: 400_000,
		reasoning: true,
	},
	{
		id: "mistralai/mistral-small-3.2-24b-instruct",
		label: "Mistral Small 3.2",
		attachments: true,
		contextWindow: 256_000,
	},
	{
		id: "qwen/qwen3.7-flash",
		label: "Qwen 3.7 Flash",
		attachments: true,
		contextWindow: 262_144,
	},
];

const MOCK_CHAT_MODELS: ChatModelOption[] = [
	{
		id: "mock-fast",
		label: "Mock Fast",
		provider: "mock",
		attachments: true,
		contextWindow: 128_000,
		reasoning: true,
	},
	{
		id: "mock-reasoning",
		label: "Mock Reasoning",
		provider: "mock",
		attachments: true,
		contextWindow: 200_000,
		reasoning: true,
	},
	{
		id: "mock-mini",
		label: "Mock Mini (text only)",
		provider: "mock",
		contextWindow: 32_000,
		webSearch: false,
		imageGeneration: false,
	},
];

const ATTACHMENT_PROVIDERS: ReadonlySet<AIProviderId> = new Set([
	"openrouter",
	"google",
	"mock",
]);

export const aiConfig = {
	get provider(): AIProviderId {
		return env.AI_PROVIDER ?? "openrouter";
	},
	/** Default model of the active provider; prefer `defaultModelFor(id)` when the id is known. */
	get defaultModel(): string {
		return this.defaultModelFor(this.provider);
	},
	/** `AI_MODEL` wins over the provider's default. */
	defaultModelFor(provider: AIProviderId): string {
		return env.AI_MODEL ?? DEFAULT_MODELS[provider];
	},
	/** Reply cap (tokens) for calls without their own `maxTokens`. */
	maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
	/** Characters across all messages on the AI chat routes. */
	maxPromptChars: DEFAULT_MAX_PROMPT_CHARS,
	/**
	 * Models offered in the chat; the first is the default, one entry hides the
	 * selector. The API accepts only ids listed here.
	 */
	get chatModels(): ChatModelOption[] {
		const provider = this.provider;
		if (provider === "mock") return MOCK_CHAT_MODELS;
		const models: ChatModelOption[] =
			provider === "openrouter"
				? env.AI_MODEL
					? [
							{ id: env.AI_MODEL, label: env.AI_MODEL, attachments: true },
							...OPENROUTER_CHAT_MODELS.filter((m) => m.id !== env.AI_MODEL),
						]
					: OPENROUTER_CHAT_MODELS
				: [
						{
							id: this.defaultModel,
							label: this.defaultModel,
							attachments: ATTACHMENT_PROVIDERS.has(provider),
						},
					];
		// Development only: mock models next to the real ones for comparison.
		return env.NODE_ENV === "development" && provider !== "noop"
			? [...models, ...MOCK_CHAT_MODELS]
			: models;
	},
	/** Composer toggles. Web search is real on OpenRouter (`:online`); images come from `aiConfig.image`. */
	get chatCapabilities(): ChatCapabilityOption[] {
		const provider = this.provider;
		const mock = provider === "mock";
		const capabilities: ChatCapabilityOption[] = [
			{ id: "reasoning" },
			{
				id: "search",
				demo: !(mock || provider === "openrouter"),
				creditSurcharge: SEARCH_CREDIT_SURCHARGE,
			},
		];
		const image = this.image;
		if (image) {
			capabilities.push({
				id: "image",
				demo: image.demo,
				creditSurcharge: IMAGE_CREDIT_SURCHARGE,
			});
		}
		// Demo output comes from the mock provider, which never runs in production.
		return env.NODE_ENV === "production" && !env.FUUTU_E2E_MOCK_AI
			? capabilities.filter((c) => !c.demo)
			: capabilities;
	},
	/** `AI_IMAGE_PROVIDER` / `AI_IMAGE_MODEL`; null = off. Outside production the demo painter stands in. */
	get image(): ImageConfig | null {
		return imageConfig();
	},
	/** Bytes per generated image; larger results are refused. */
	chatMaxImageBytes: 4 * 1024 * 1024,
	/** Tokens, when a model sets none. */
	defaultContextWindow: 128_000,
	/** Server-owned, never from the client. */
	chatInstructions: [
		"You are a helpful assistant inside a SaaS app.",
		"Answer in the language of the user. Use Markdown; put code in fenced code blocks with a language.",
		"Use the available tools when they help. When a tool execution is not approved, do not retry it.",
	].join("\n"),
	/** Tool call → result → answer counts as two steps. */
	chatMaxSteps: 5,
	/** Bytes per file, before base64. Requests are capped at 1 MB. */
	chatMaxAttachmentBytes: 512 * 1024,
	chatAttachmentTypes: [
		"image/png",
		"image/jpeg",
		"image/webp",
		"image/gif",
		"application/pdf",
	] as readonly string[],
};
