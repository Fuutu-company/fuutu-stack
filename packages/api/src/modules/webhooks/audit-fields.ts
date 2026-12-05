/**
 * The host of a webhook URL — what the audit log keeps of it. Paths and
 * query strings often carry tokens, so they never reach the log.
 */
export function webhookHost(url: string): string | null {
	try {
		return new URL(url).host;
	} catch {
		return null;
	}
}
