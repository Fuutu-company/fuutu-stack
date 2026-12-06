import { aiConfig } from "@fuutu/ai/config";
import type { ChatSettings } from "../components/chat-types";

/**
 * The chat settings the client needs, read on the server: the offered
 * models and capabilities, attachment rules and where to top up credits — the
 * org's credits page for an org chat (only for a viewer who may open it:
 * `canOpenOrgCredits`), the personal one otherwise.
 */
export function chatSettings(
	slug?: string,
	{ canOpenOrgCredits = true }: { canOpenOrgCredits?: boolean } = {},
): ChatSettings {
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
				// Demo output is not charged.
				creditSurcharge: demo ? 0 : (creditSurcharge ?? 0),
			}),
		),
		attachmentTypes: aiConfig.chatAttachmentTypes,
		maxAttachmentBytes: aiConfig.chatMaxAttachmentBytes,
		creditsHref: slug
			? canOpenOrgCredits
				? `/organizations/${encodeURIComponent(slug)}/settings/credits`
				: null
			: "/settings/credits",
	};
}
