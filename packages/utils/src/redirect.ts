/**
 * Open-redirect guard: allows relative `/` paths and exact `allowedOrigins`
 * (`scheme://host[:port]`); anything else returns `fallback`.
 */
export function getSafeRedirect(
	target: string | null | undefined,
	options: { fallback?: string; allowedOrigins?: string[] } = {},
): string {
	const { fallback = "/", allowedOrigins = [] } = options;

	if (!target || typeof target !== "string") return fallback;
	const trimmed = target.trim();
	if (trimmed.length === 0) return fallback;

	// Protocol-relative (//evil.com).
	if (trimmed.startsWith("//")) return fallback;

	// Browsers normalize `/\evil.com` (and control chars or whitespace) to `//evil.com`.
	if (trimmed.startsWith("/")) {
		// Not decoded on purpose: browsers keep `%5c` literal in a Location path,
		// and decoding would add a second normalization layer.
		const next = trimmed.charCodeAt(1);
		if (next === 0x5c || next <= 0x20) return fallback;
		return trimmed;
	}

	if (trimmed.startsWith("\\")) return fallback;

	try {
		const url = new URL(trimmed);
		if (allowedOrigins.includes(url.origin)) return url.toString();
		return fallback;
	} catch {
		return fallback;
	}
}
