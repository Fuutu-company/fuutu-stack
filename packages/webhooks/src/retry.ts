import { webhooksConfig } from "./config";

/**
 * Exponential backoff with equal jitter (spreads retries of a failed wave).
 * Keep in sync with the SQL backoff in `recoverStaleDeliveries` (@fuutu/db).
 */
export function calculateNextRetry(attempt: number): Date {
	const base = Math.min(
		2 ** attempt * webhooksConfig.retryBaseDelayMs,
		webhooksConfig.maxRetryDelayMs,
	);
	const jittered = base * (0.5 + Math.random() * 0.5);
	return new Date(Date.now() + jittered);
}
