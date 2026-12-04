/** A model the chat offers (from `aiConfig.chatModels`, passed by the page). */
export type ChatModelOption = {
	id: string;
	label: string;
	attachments?: boolean;
};

/** Server-side chat settings the page hands to the client. */
export type ChatSettings = {
	models: ChatModelOption[];
	attachmentTypes: readonly string[];
	maxAttachmentBytes: number;
	/** Where "Top up credits" leads for this chat's owner. */
	creditsHref: string;
};
