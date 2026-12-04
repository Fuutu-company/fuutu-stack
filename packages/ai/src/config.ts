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
	/** Provider model id, e.g. `openai/gpt-4o-mini` on OpenRouter. */
	id: string;
	/** Name shown in the model selector. */
	label: string;
	/** The model accepts image and PDF attachments. */
	attachments?: boolean;
}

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
		const id = this.defaultModel;
		return [
			{
				id,
				label: id,
				attachments: ATTACHMENT_PROVIDERS.has(this.provider),
			},
		];
	},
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
