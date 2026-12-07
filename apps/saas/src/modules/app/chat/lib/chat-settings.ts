import { aiConfig } from "@fuutu/ai/config";
import type { ChatSettings } from "../components/chat-types";

export function chatSettings(slug?: string): ChatSettings {
	return {
		models: aiConfig.chatModels.map((model) => ({
			id: model.id,
			label: model.label,
			attachments: model.attachments === true,
			provider: model.provider ?? aiConfig.provider,
			reasoning: model.reasoning === true,
			webSearch: model.webSearch !== false,
			imageGeneration: model.imageGeneration !== false,
			contextWindow: model.contextWindow ?? aiConfig.defaultContextWindow,
		})),
		capabilities: aiConfig.chatCapabilities.map(
			({ id, demo, creditSurcharge }) => ({
				id,
				demo: demo === true,
				creditSurcharge: demo ? 0 : (creditSurcharge ?? 0),
			}),
		),
		attachmentTypes: aiConfig.chatAttachmentTypes,
		maxAttachmentBytes: aiConfig.chatMaxAttachmentBytes,
		creditsHref: slug
			? `/organizations/${encodeURIComponent(slug)}/settings/credits`
			: "/settings/credits",
	};
}
