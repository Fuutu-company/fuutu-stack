import type { ChatMessageMetadata, ChatUIMessage } from "@fuutu/ai/chat";

/** A stored chat message row (the fields the chat needs). */
export type ChatMessageRow = {
	id: string;
	role: string;
	content: string;
	parts?: unknown;
	metadata?: unknown;
};

const TOOL_PART = /^tool-(.+)$/;

/**
 * Stored rows (chronological) → AI SDK UI messages. Rows from before the
 * `parts` column become one text part; `system` rows are skipped (the
 * system prompt is server-owned); tool parts of tools that no longer exist
 * are dropped so a removed tool does not break old conversations.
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

/** Characters a message adds to the prompt (text, tool payloads, files). */
export function messageChars(message: ChatUIMessage): number {
	return JSON.stringify(message.parts).length;
}

/**
 * Keeps the newest messages that fit `budget` characters; the last message
 * is always kept (the caller rejects it when it alone is too long). The
 * window never starts with an assistant message.
 */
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
