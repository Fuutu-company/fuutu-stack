/** A model the chat offers (from `aiConfig.chatModels`, passed by the page). */
export type ChatModelOption = {
	id: string;
	label: string;
	attachments?: boolean;
	/** Provider id — groups the model selector ("openrouter", "mock", …). */
	provider?: string;
	/** The model can reason on request — enables the Reasoning toggle. */
	reasoning?: boolean;
	/** Web search works with this model. */
	webSearch?: boolean;
	/** The model can call the image tool. */
	imageGeneration?: boolean;
	/** Context window in tokens. */
	contextWindow?: number;
};

/** A capability the composer offers as a toggle (`aiConfig.chatCapabilities`). */
export type ChatCapabilityOption = {
	id: "reasoning" | "search" | "image";
	/** Scripted demo output — marked "Demo" in the UI. */
	demo?: boolean;
	/** Flat credits per use on top of the tokens (per search request / per image). */
	creditSurcharge?: number;
};

export type ChatCapabilityId = ChatCapabilityOption["id"];

export type ReasoningEffort = "low" | "medium" | "high";

/** The capabilities switched on for a message (the API's `capabilities`). */
export type ChatCapabilities = {
	/** Reasoning with this effort; omitted = off. */
	reasoning?: ReasoningEffort;
	search?: boolean;
	image?: boolean;
};

/** Server-side chat settings the page hands to the client. */
export type ChatSettings = {
	models: ChatModelOption[];
	capabilities: ChatCapabilityOption[];
	attachmentTypes: readonly string[];
	maxAttachmentBytes: number;
	/**
	 * Where "Top up credits" leads for this chat's owner; null when the
	 * viewer may not open it (a plain org member uses the app and never
	 * configures the org) — the alert then only says the limit is reached.
	 */
	creditsHref: string | null;
};
