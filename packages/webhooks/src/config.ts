import type { WebhookConfig } from "./types";

// Tune retry aggressiveness and timeouts here.
export const webhooksConfig: WebhookConfig = {
	maxRetries: 5,
	retryBaseDelayMs: 1000,
	// Also enforced by recoverStaleDeliveries in @fuutu/db.
	maxRetryDelayMs: 60 * 60 * 1000,
	timeoutMs: 10000,
	staleProcessingTimeoutMs: 5 * 60 * 1000,
	// Caps the stored response body so a receiver can't bloat the table.
	maxResponseBodyBytes: 64 * 1024,
	// Caps the event payload at dispatch time.
	maxPayloadBytes: 64 * 1024,
};
