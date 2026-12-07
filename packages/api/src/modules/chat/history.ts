import type { ChatMessageMetadata, ChatUIMessage } from "@fuutu/ai/chat";

export type ChatMessageRow = {
	id: string;
	role: string;
	content: string;
	parts?: unknown;
	metadata?: unknown;
};

const TOOL_PART = /^tool-(.+)$/;

/**
 * Stored rows → AI SDK UI messages. `system` rows are skipped (server-owned), and parts of removed
 * tools are dropped so old conversations keep working.
 */
export function rowsToUIMessages(
	rows: ChatMessageRow[],
	toolNames: ReadonlySet<string>,
): ChatUIMessage[] {
	const messages: ChatUIMessage[] = [];
	for (const row of rows) {
		if (row.role !== "user" && row.role !== "assistant") continue;
		const stored = Array.isArray(row.parts)
			? (row.parts as ChatUIMessage["parts"])
			: [{ type: "text" as const, text: row.content }];
		const parts = stored.filter((part) => {
			const tool = TOOL_PART.exec(part.type);
			return !tool?.[1] || toolNames.has(tool[1]);
		});
		if (parts.length === 0) continue;
		messages.push({
			id: row.id,
			role: row.role,
			parts,
			...(row.metadata && typeof row.metadata === "object"
				? { metadata: row.metadata as ChatMessageMetadata }
				: {}),
		});
	}
	return messages;
}

/** Characters a message adds to the prompt. */
export function messageChars(message: ChatUIMessage): number {
	return JSON.stringify(message.parts).length;
}

/** Newest messages within `budget` characters; the last one is always kept, and the window never starts with an assistant message. */
export function fitHistory(
	messages: ChatUIMessage[],
	budget: number,
): ChatUIMessage[] {
	let remaining = budget;
	let start = messages.length;
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i] as ChatUIMessage;
		remaining -= messageChars(message);
		if (remaining < 0 && i < messages.length - 1) break;
		start = i;
	}
	while (start < messages.length - 1 && messages[start]?.role !== "user") {
		start += 1;
	}
	return messages.slice(start);
}
