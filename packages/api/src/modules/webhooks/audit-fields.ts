/** Host only: paths and query strings often carry tokens. */
export function webhookHost(url: string): string | null {
	try {
		return new URL(url).host;
	} catch {
		return null;
	}
}
