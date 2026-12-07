import { analyticsConfig } from "./config";

const RELATIVE_BASE = "http://relative.invalid";
const RELATIVE_ORIGIN = new URL(RELATIVE_BASE).origin;

/**
 * Drops `analyticsConfig.redactedQueryParams` (also inside relative-URL values
 * like `?redirect=/auth/verify?token=…`), so auth secrets never reach the provider.
 */
export function redactUrl(url: string): string {
	if (!url.includes("?")) return url;
	const redacted = new Set(
		analyticsConfig.redactedQueryParams.map((name) => name.toLowerCase()),
	);
	let parsed: URL;
	try {
		parsed = new URL(url, RELATIVE_BASE);
	} catch {
		return url;
	}
	const kept = new URLSearchParams();
	for (const [key, value] of parsed.searchParams) {
		if (redacted.has(key.toLowerCase())) continue;
		kept.append(key, value.startsWith("/") ? redactUrl(value) : value);
	}
	const search = kept.size > 0 ? `?${kept.toString()}` : "";
	const rest = `${parsed.pathname}${search}${parsed.hash}`;
	return parsed.origin === RELATIVE_ORIGIN ? rest : `${parsed.origin}${rest}`;
}
