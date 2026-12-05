/** A model the chat offers (from `aiConfig.chatModels`, passed by the page). */
export type ChatModelOption = {
	id: string;
	label: string;
	attachments?: boolean;
	/** Provider id — groups the model selector ("openrouter", "mock", …). */
	provider?: string;
	reasoning?: boolean;
	/** Context window in tokens. */
	contextWindow?: number;
};

/** A chat mode the composer offers (`aiConfig.chatModes`). */
export type ChatModeOption = {
	id: "chat" | "reasoning" | "search" | "image";
	/** Scripted demo output — marked "Demo" in the UI. */
	demo?: boolean;
	/** Flat credits per reply on top of the tokens (shown in the mode menu). */
	creditSurcharge?: number;
};

/** Server-side chat settings the page hands to the client. */
export type ChatSettings = {
	models: ChatModelOption[];
	modes: ChatModeOption[];
	attachmentTypes: readonly string[];
	maxAttachmentBytes: number;
	/** Where "Top up credits" leads for this chat's owner. */
	creditsHref: string;
};
