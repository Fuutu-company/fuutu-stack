import { aiConfig } from "@fuutu/ai/config";
import type { ChatSettings } from "../components/chat-types";

/**
 * The chat settings the client needs, read on the server: the offered
 * models, attachment rules and where to top up credits — the org's credits
 * page for an org chat, the personal one otherwise.
 */
export function chatSettings(slug?: string): ChatSettings {
	return {
		models: aiConfig.chatModels.map(({ id, label, attachments }) => ({
			id,
			label,
			attachments: attachments === true,
		})),
		attachmentTypes: aiConfig.chatAttachmentTypes,
		maxAttachmentBytes: aiConfig.chatMaxAttachmentBytes,
		creditsHref: slug
			? `/organizations/${encodeURIComponent(slug)}/settings/credits`
			: "/settings/credits",
	};
}
