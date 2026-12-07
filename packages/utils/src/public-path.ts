/** A string matches by prefix on a segment boundary; `{ exact }` matches only that path. */
export type PublicPathEntry = string | { readonly exact: string };

function matchesPrefix(pathname: string, prefix: string): boolean {
	if (pathname === prefix) return true;
	return pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
}

export function matchesPublicPath(
	pathname: string,
	entries: readonly PublicPathEntry[],
): boolean {
	return entries.some((entry) =>
		typeof entry === "string"
			? matchesPrefix(pathname, entry)
			: pathname === entry.exact,
	);
}
