import { aiConfig } from "@fuutu/ai/config";
import type { ChatSettings } from "../components/chat-types";

/**
 * The chat settings the client needs, read on the server: the offered
 * models and modes, attachment rules and where to top up credits — the
 * org's credits page for an org chat, the personal one otherwise.
 */
export function chatSettings(slug?: string): ChatSettings {
	return {
		models: aiConfig.chatModels.map((model) => ({
			id: model.id,
			label: model.label,
			attachments: model.attachments === true,
			provider: model.provider ?? aiConfig.provider,
			reasoning: model.reasoning === true,
			contextWindow: model.contextWindow ?? aiConfig.defaultContextWindow,
		})),
		modes: aiConfig.chatModes.map(({ id, demo }) => ({
			id,
			demo: demo === true,
		})),
		attachmentTypes: aiConfig.chatAttachmentTypes,
		maxAttachmentBytes: aiConfig.chatMaxAttachmentBytes,
		creditsHref: slug
			? `/organizations/${encodeURIComponent(slug)}/settings/credits`
			: "/settings/credits",
	};
}
