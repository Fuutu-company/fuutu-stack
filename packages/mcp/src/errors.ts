/** A tool failure whose message is safe to show; other errors become "Internal error". */
export class McpToolError extends Error {
	override name = "McpToolError";
}
