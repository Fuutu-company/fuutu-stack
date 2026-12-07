export type HtmlArtifact = { title: string; html: string };

/** The first complete ```html block that is a page; null while still streaming. */
export function extractHtmlArtifact(markdown: string): HtmlArtifact | null {
	const match = markdown.match(/```html[^\n]*\n([\s\S]*?)\n```/i);
	const html = match?.[1]?.trim();
	if (!html || !/<[a-z][\s\S]*>/i.test(html)) return null;
	const title = html.match(/<title>([^<]{1,80})<\/title>/i)?.[1]?.trim();
	return { title: title || "index.html", html };
}
