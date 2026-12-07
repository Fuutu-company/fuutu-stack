import type { LanguageModel } from "ai";
import { IMAGE_TOOL } from "./chat/image";
import {
	aiConfig,
	type ChatCapabilityId,
	type ChatCapabilityOption,
	type ChatModelOption,
	type ReasoningEffort,
} from "./config";
import { getAIProvider } from "./provider";

/** All off when omitted. */
export type ChatCapabilityRequest = {
	/** Omitted = off. */
	reasoning?: ReasoningEffort;
	search?: boolean;
	image?: boolean;
};

export type ResolvedChatModel = {
	option: ChatModelOption;
	/** Offered and supported. */
	capabilities: ChatCapabilityRequest;
	/** Call it after the credit check. */
	languageModel: () => LanguageModel;
	/** A demo capability is on. */
	demo: boolean;
	/** Undefined = provider default. */
	reasoning: ReasoningEffort | undefined;
	/** 0 when off, demo or unset. */
	surcharge: { searchPerRequest: number; imagePerImage: number };
};

/** The composer gates its toggles on this. */
export function modelSupports(
	option: ChatModelOption,
	capability: ChatCapabilityId,
): boolean {
	if (capability === "reasoning") return option.reasoning === true;
	if (capability === "search") return option.webSearch !== false;
	return option.imageGeneration !== false;
}

const CAPABILITY_INSTRUCTIONS: Record<ChatCapabilityId, string> = {
	reasoning:
		"reasoning — think the problem through step by step before you answer, then give a concise result.",
	search:
		"web search — answer from current web results; cite every claim with [1], [2] … in the order of your sources.",
	image: `image generation — when the user wants a picture, call the ${IMAGE_TOOL} tool with a detailed prompt.`,
};

const ORDER: ChatCapabilityId[] = ["reasoning", "search", "image"];

export function enabledCapabilities(
	request: ChatCapabilityRequest,
): ChatCapabilityId[] {
	return ORDER.filter((id) =>
		id === "reasoning" ? request.reasoning !== undefined : request[id] === true,
	);
}

/** Base instructions plus a `Capabilities: …` line (the mock provider reads it). */
export function chatInstructionsFor(request: ChatCapabilityRequest): string {
	const enabled = enabledCapabilities(request);
	if (enabled.length === 0) return aiConfig.chatInstructions;
	return [
		aiConfig.chatInstructions,
		`Capabilities: ${enabled.join(", ")}.`,
		...enabled.map((id) => `- ${CAPABILITY_INSTRUCTIONS[id]}`),
	].join("\n");
}

const charge = (capability: ChatCapabilityOption | undefined) =>
	capability && !capability.demo
		? Math.max(0, capability.creditSurcharge ?? 0)
		: 0;

/**
 * Only ids in `aiConfig.chatModels` and offered capabilities the model
 * supports; null otherwise. Real web search on OpenRouter uses `:online`.
 */
export function resolveChatModel(
	modelId: string | undefined,
	request: ChatCapabilityRequest = {},
): ResolvedChatModel | null {
	const option = modelId
		? aiConfig.chatModels.find((m) => m.id === modelId)
		: aiConfig.chatModels[0];
	if (!option) return null;
	const offered = aiConfig.chatCapabilities;
	const enabled = enabledCapabilities(request);
	for (const id of enabled) {
		if (!offered.some((c) => c.id === id) || !modelSupports(option, id)) {
			return null;
		}
	}
	const find = (id: ChatCapabilityId) =>
		enabled.includes(id) ? offered.find((c) => c.id === id) : undefined;
	const search = find("search");
	const image = find("image");
	const capabilities: ChatCapabilityRequest = {
		...(request.reasoning ? { reasoning: request.reasoning } : {}),
		...(search ? { search: true } : {}),
		...(image ? { image: true } : {}),
	};
	const surcharge = {
		searchPerRequest: charge(search),
		imagePerImage: charge(image),
	};
	const providerId = option.provider ?? aiConfig.provider;
	const reasoning = request.reasoning;
	// Demo web search: the provider cannot search, so the mock answers.
	if (search?.demo && providerId !== "mock") {
		return {
			option,
			capabilities,
			languageModel: () => getAIProvider("mock").languageModel("demo-search"),
			demo: true,
			reasoning,
			surcharge,
		};
	}
	const providerModelId =
		search && providerId === "openrouter" ? `${option.id}:online` : option.id;
	return {
		option,
		capabilities,
		languageModel: () =>
			getAIProvider(providerId).languageModel(providerModelId),
		demo: image?.demo === true,
		reasoning,
		surcharge,
	};
}
