/** An HTML document a reply wrote — previewable as an artifact. */
export type HtmlArtifact = { title: string; html: string };

/**
 * The first complete ```html fenced block of a reply that is a page (has
 * markup), with its `<title>` as the name. Null while the fence is still
 * streaming or when there is none.
 */
export function extractHtmlArtifact(markdown: string): HtmlArtifact | null {
	const match = markdown.match(/```html[^\n]*\n([\s\S]*?)\n```/i);
	const html = match?.[1]?.trim();
	if (!html || !/<[a-z][\s\S]*>/i.test(html)) return null;
	const title = html.match(/<title>([^<]{1,80})<\/title>/i)?.[1]?.trim();
	return { title: title || "index.html", html };
}
