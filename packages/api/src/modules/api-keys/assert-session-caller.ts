import type { ApiKeyAuth } from "../../context";
import { assertSessionCaller as assertSessionOnly } from "../../orpc/middleware/authorize";

/** Session-only: a key that could mint or revoke keys would turn one leak into a persistent foothold. */
export function assertSessionCaller(context: {
	apiKey: Pick<ApiKeyAuth, "id"> | null;
}): void {
	assertSessionOnly(context, "API keys cannot manage API keys");
}
