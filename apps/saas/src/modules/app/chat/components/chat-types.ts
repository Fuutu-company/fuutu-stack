export type ChatModelOption = {
	id: string;
	label: string;
	attachments?: boolean;
	/** Groups the model selector. */
	provider?: string;
	reasoning?: boolean;
	webSearch?: boolean;
	imageGeneration?: boolean;
	contextWindow?: number;
};

export type ChatCapabilityOption = {
	id: "reasoning" | "search" | "image";
	/** Scripted demo output, marked "Demo". */
	demo?: boolean;
	/** Flat credits per use on top of the tokens. */
	creditSurcharge?: number;
};

export type ChatCapabilityId = ChatCapabilityOption["id"];

export type ReasoningEffort = "low" | "medium" | "high";

export type ChatCapabilities = {
	/** Omitted = off. */
	reasoning?: ReasoningEffort;
	search?: boolean;
	image?: boolean;
};

export type ChatSettings = {
	models: ChatModelOption[];
	capabilities: ChatCapabilityOption[];
	attachmentTypes: readonly string[];
	maxAttachmentBytes: number;
	creditsHref: string;
};
