import { resolveAIProvider } from "../provider";
import type { AIMessage } from "../types";

/** @deprecated Use `resolveAIProvider().stream()` and build your own `Response`. */
export async function createStreamingResponse(messages: AIMessage[]) {
	const provider = resolveAIProvider();
	const stream = await provider.stream(messages);
	return new Response(stream, {
		headers: {
			"content-type": "text/plain; charset=utf-8",
			"cache-control": "no-cache",
		},
	});
}
