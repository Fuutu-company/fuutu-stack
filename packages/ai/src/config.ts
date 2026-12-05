import { env } from "@fuutu/env/saas";
import { DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_MAX_PROMPT_CHARS } from "./limits";
import type { AIProviderId } from "./types";

/**
 * AI configuration — owned by @fuutu/ai.
 *
 * Provider selection is env-driven: `AI_PROVIDER` picks the active provider
 * and `AI_MODEL` overrides the default model. API keys are runtime secrets
 * (config.md §5) and stay in the resolver, not in config.
 *
 * Default provider is `openrouter` — an OpenAI-compatible gateway that
 * routes to many model vendors behind a single API key. Set `AI_PROVIDER`
 * to `google`/`openai`/`anthropic`/`noop` to switch.
 */

/** Per-provider default models — model ID formats differ per provider
 * (OpenRouter is vendor-prefixed, Google/OpenAI/Anthropic are bare). */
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
	/** Provider model id, e.g. `openai/gpt-5-nano` on OpenRouter. Unique in the list. */
	id: string;
	/** Name shown in the model selector. */
	label: string;
	/** The model accepts image and PDF attachments. */
	attachments?: boolean;
	/** The provider that serves the model. Default: the active provider. */
	provider?: AIProviderId;
	/** Context window in tokens — drives the usage ring in the composer. */
	contextWindow?: number;
	/** The model thinks before it answers (shown as a hint in the selector). */
	reasoning?: boolean;
}

/** How the chat answers: picked per message in the composer. */
export type ChatModeId = "chat" | "reasoning" | "search" | "image";

export interface ChatModeOption {
	id: ChatModeId;
	/**
	 * The active provider cannot do this for real: the mode answers with
	 * the mock provider's scripted demo output and the UI marks it "Demo".
	 */
	demo?: boolean;
	/**
	 * Flat credits charged on the `ai_tokens` meter per reply in this mode,
	 * on top of the tokens — for provider fees that are not tokens (web
	 * search on OpenRouter bills per request). Not charged for demo output.
	 */
	creditSurcharge?: number;
}

/**
 * Credits per web-search reply: about $0.02, the OpenRouter web plugin fee
 * for its default 5 results (checked 2026-12), at the kit's top-up price
 * of $10 per 100 000 `ai_tokens` credits. Match it to your provider and
 * your credit price.
 */
export const SEARCH_CREDIT_SURCHARGE = 200;

/**
 * Cheap OpenRouter models with tool calling (prices on openrouter.ai/models,
 * checked 2026-12). The first one is the default.
 */
const OPENROUTER_CHAT_MODELS: ChatModelOption[] = [
	{
		id: "google/gemini-2.5-flash-lite",
		label: "Gemini 2.5 Flash Lite",
		attachments: true,
		contextWindow: 1_048_576,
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

/** The mock provider's models: scripted demo output, no API key. */
const MOCK_CHAT_MODELS: ChatModelOption[] = [
	{
		id: "mock-fast",
		label: "Mock Fast",
		provider: "mock",
		attachments: true,
		contextWindow: 128_000,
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
	},
];

/** Providers whose default model reads images and PDFs. */
const ATTACHMENT_PROVIDERS: ReadonlySet<AIProviderId> = new Set([
	"openrouter",
	"google",
	"mock",
]);

export const aiConfig = {
	get provider(): AIProviderId {
		return env.AI_PROVIDER ?? "openrouter";
	},
	/**
	 * Default model for the *active* provider. Prefer
	 * `aiConfig.defaultModelFor(id)` when the provider id is known —
	 * this getter assumes the configured provider.
	 */
	get defaultModel(): string {
		return this.defaultModelFor(this.provider);
	},
	/** `AI_MODEL` env override wins; otherwise the provider's default. */
	defaultModelFor(provider: AIProviderId): string {
		return env.AI_MODEL ?? DEFAULT_MODELS[provider];
	},
	/** Reply cap (tokens) for every provider call without its own `maxTokens`. */
	maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
	/** Prompt cap (characters across all messages) on the AI chat routes. */
	maxPromptChars: DEFAULT_MAX_PROMPT_CHARS,
	/**
	 * Models offered in the chat. One entry hides the model selector; the
	 * first entry is the default. The API only accepts ids listed here.
	 * Add models of the active provider, e.g.
	 * `{ id: "anthropic/claude-sonnet-4.5", label: "Claude Sonnet", attachments: true }`.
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
		// Development only: the mock models next to the real ones, so every
		// chat feature can be compared with the scripted demo output.
		return env.NODE_ENV === "development" && provider !== "noop"
			? [...models, ...MOCK_CHAT_MODELS]
			: models;
	},
	/**
	 * Chat modes in the composer. `demo: true` answers with the mock
	 * provider's scripted output (marked "Demo" in the UI) — set it to
	 * false once your provider does the mode for real. Web search runs for
	 * real on OpenRouter (the `:online` model variant).
	 */
	get chatModes(): ChatModeOption[] {
		const provider = this.provider;
		const real = provider === "mock";
		const modes: ChatModeOption[] = [
			{ id: "chat" },
			{ id: "reasoning" },
			{
				id: "search",
				demo: !(real || provider === "openrouter"),
				creditSurcharge: SEARCH_CREDIT_SURCHARGE,
			},
			{ id: "image", demo: !real },
		];
		// Demo output comes from the mock provider, which never runs in a
		// production deployment — there, demo modes are not offered.
		return env.NODE_ENV === "production" && !env.FUUTU_E2E_MOCK_AI
			? modes.filter((m) => !m.demo)
			: modes;
	},
	/** Context window when a model sets none (tokens). */
	defaultContextWindow: 128_000,
	/** System instructions for the chat — server-owned, never from the client. */
	chatInstructions: [
		"You are a helpful assistant inside a SaaS app.",
		"Answer in the language of the user. Use Markdown; put code in fenced code blocks with a language.",
		"Use the available tools when they help. When a tool execution is not approved, do not retry it.",
	].join("\n"),
	/** Model steps per reply (tool call → result → answer counts as two). */
	chatMaxSteps: 5,
	/** Attachment cap per file (bytes, before base64). Requests are capped at 1 MB. */
	chatMaxAttachmentBytes: 512 * 1024,
	/** Attachment types the chat accepts when the model supports attachments. */
	chatAttachmentTypes: [
		"image/png",
		"image/jpeg",
		"image/webp",
		"image/gif",
		"application/pdf",
	] as readonly string[],
};
