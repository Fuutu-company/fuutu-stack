"use client";

import { useEffect, useState } from "react";

/** Candidates from `<base>.<locale>.<theme>.<ext>` down to `<base>.<ext>`, deduplicated. */
export function buildImageCandidates(
	base: string,
	ext: string,
	locale: string,
	theme: string,
): string[] {
	return Array.from(
		new Set([
			`${base}.${locale}.${theme}.${ext}`,
			`${base}.${locale}.${ext}`,
			`${base}.en.${theme}.${ext}`,
			`${base}.en.${ext}`,
			`${base}.${ext}`,
		]),
	);
}

export type LocaleThemeImageContext = {
	/** Default: "en". */
	locale?: string;
	/** Resolution waits for a value. */
	theme?: string;
};

/**
 * First candidate whose `HEAD` request returns 2xx (`<base>.<locale>.<theme>.<ext>` first), else `null`.
 * Fires up to 5 sequential requests per input change; pass a fixed path when it is known.
 */
export function useLocaleThemeImage(
	base: string,
	ext = "webp",
	context: LocaleThemeImageContext = {},
): string | null {
	const { locale = "en", theme: resolvedTheme } = context;
	const [src, setSrc] = useState<string | null>(null);

	useEffect(() => {
		// Never render a stale image while inputs change.
		setSrc(null);
		if (!resolvedTheme) return;

		const theme = resolvedTheme === "dark" ? "dark" : "light";
		const candidates = buildImageCandidates(base, ext, locale, theme);

		let cancelled = false;

		async function resolve() {
			for (const candidate of candidates) {
				if (cancelled) break;
				try {
					const res = await fetch(candidate, { method: "HEAD" });
					if (res.ok) {
						if (!cancelled) setSrc(candidate);
						return;
					}
				} catch {
					// try next candidate
				}
			}
			if (!cancelled) setSrc(null);
		}

		resolve();
		return () => {
			cancelled = true;
		};
	}, [base, ext, locale, resolvedTheme]);

	return src;
}
