import { useEffect } from "react";

export function urlWithoutQueryParam(
	href: string,
	name: string,
): string | null {
	const url = new URL(href);
	if (!url.searchParams.has(name)) return null;
	url.searchParams.delete(name);
	return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Drops a one-time secret from the URL (history, shared links, Referer).
 * Read the value into state first: `useSearchParams()` follows the new URL.
 */
export function useStripQueryParam(name: string, value: string | null): void {
	useEffect(() => {
		if (!value) return;
		const next = urlWithoutQueryParam(window.location.href, name);
		if (next !== null) window.history.replaceState(null, "", next);
	}, [name, value]);
}
