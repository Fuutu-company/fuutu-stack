import type { LanguageModel } from "ai";
import {
	aiConfig,
	type ChatModeId,
	type ChatModelOption,
	type ChatModeOption,
} from "./config";
import { getAIProvider } from "./provider";

/** What the chat answers with: the model, its option and the mode. */
export type ResolvedChatModel = {
	option: ChatModelOption;
	mode: ChatModeOption;
	/** Resolves the provider model — call it after the credit check. */
	languageModel: () => LanguageModel;
	/** The mode is scripted demo output (`ChatModeOption.demo`). */
	demo: boolean;
	/** Flat credits charged on top of the tokens (`ChatModeOption.creditSurcharge`; 0 for demo output). */
	creditSurcharge: number;
};

const MODE_INSTRUCTIONS: Record<ChatModeId, string> = {
	chat: "",
	reasoning:
		"Think the problem through step by step before you answer, then give a concise result.",
	search:
		"Answer from current web results. Cite every claim with [1], [2] … in the order of your sources.",
	image: "The user wants an image. Create it from the prompt.",
};

/**
 * The chat instructions for one request: the server-owned base plus the
 * mode line (`Chat mode: <id>` — the mock provider reads it).
 */
export function chatInstructionsFor(mode: ChatModeId): string {
	if (mode === "chat") return aiConfig.chatInstructions;
	return [
		aiConfig.chatInstructions,
		`Chat mode: ${mode}. ${MODE_INSTRUCTIONS[mode]}`,
	].join("\n");
}

/**
 * Resolves the model and mode a chat request asked for — only ids listed
 * in `aiConfig.chatModels` / `aiConfig.chatModes`; null for anything else.
 * A demo mode answers with the mock provider's scripted output; web search
 * on OpenRouter uses the model's `:online` variant.
 */
export function resolveChatModel(
	modelId: string | undefined,
	modeId: ChatModeId = "chat",
): ResolvedChatModel | null {
	const option = modelId
		? aiConfig.chatModels.find((m) => m.id === modelId)
		: aiConfig.chatModels[0];
	const mode = aiConfig.chatModes.find((m) => m.id === modeId);
	if (!option || !mode) return null;
	const providerId = option.provider ?? aiConfig.provider;
	if (mode.demo && providerId !== "mock") {
		return {
			option,
			mode,
			languageModel: () =>
				getAIProvider("mock").languageModel(`demo-${mode.id}`),
			demo: true,
			creditSurcharge: 0,
		};
	}
	const providerModelId =
		mode.id === "search" && providerId === "openrouter"
			? `${option.id}:online`
			: option.id;
	return {
		option,
		mode,
		languageModel: () =>
			getAIProvider(providerId).languageModel(providerModelId),
		demo: false,
		creditSurcharge: Math.max(0, mode.creditSurcharge ?? 0),
	};
}
