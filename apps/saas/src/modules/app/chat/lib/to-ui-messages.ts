import type { UIMessage } from "ai";

type StoredMessage = {
	id: string;
	role: string;
	content: string;
	parts?: unknown;
	metadata?: unknown;
};

/**
 * Stored chat rows → `useChat` messages. Rows from before the `parts`
 * column (or written by the text-only API) become one text part.
 */
export function toUIMessages(rows: StoredMessage[]): UIMessage[] {
	return rows.flatMap((row): UIMessage[] => {
		if (row.role !== "user" && row.role !== "assistant") return [];
		const parts = Array.isArray(row.parts)
			? (row.parts as UIMessage["parts"])
			: [{ type: "text" as const, text: row.content }];
		return [
			{
				id: row.id,
				role: row.role,
				parts,
				...(row.metadata && typeof row.metadata === "object"
					? { metadata: row.metadata }
					: {}),
			},
		];
	});
}

/** Plain text of a message's text parts. */
export function textOf(message: Pick<UIMessage, "parts">): string {
	return message.parts
		.map((part) => (part.type === "text" ? part.text : ""))
		.filter(Boolean)
		.join("\n\n");
}
