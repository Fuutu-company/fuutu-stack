"use client";

import { cn } from "@fuutu/ui";
import type { ComponentProps } from "react";

/*
 * Adapted from AI Elements `web-preview` (vercel/ai-elements, Apache-2.0).
 * Kit changes: renders model-written HTML from `srcDoc` only — never a
 * URL — in a sandbox WITHOUT `allow-same-origin` (the page cannot reach
 * the app's cookies, storage or DOM) and behind a CSP that blocks fetches,
 * remote scripts, images, fonts and form posts.
 *
 * The CSP does NOT stop navigation: a script can still send data out by
 * navigating the frame (`location = …`), and WebRTC is not covered by
 * `connect-src`. So scripts are OFF by default (`sandbox=""`) and
 * `<meta http-equiv>` (refresh) is stripped — the static page cannot leave
 * on its own. `allowScripts` is for an explicit, warned user action only.
 * A link the user clicks can still navigate the frame.
 * No navigation bar or console: there is nothing to navigate to.
 */

/** CSP of the preview document: inline code and data: media only. */
const PREVIEW_CSP =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";

/** `<meta http-equiv=…>` tags (refresh, a weaker CSP, cookies) — regex fallback. */
const META_HTTP_EQUIV = /<meta\b[^>]*\bhttp-equiv\b[^>]*>/gi;
/** `<script>` elements — regex fallback. */
const SCRIPT = /<script\b[\s\S]*?<\/script\s*>/gi;

/**
 * Cleans the model's page: drops every `<meta http-equiv>` — a `refresh`
 * would navigate the frame (and carry data in its URL) without any
 * script — and, for the static preview, its `<script>` elements (they
 * could not run anyway; this keeps the console free of sandbox errors).
 * The browser's parser decodes the attributes, so encoded tricks are
 * caught too; outside a browser a regex does the same job.
 */
export function sanitizePreview(
	html: string,
	{ scripts }: { scripts: boolean },
): string {
	if (typeof DOMParser === "undefined") {
		const cleaned = html.replace(META_HTTP_EQUIV, "");
		return scripts ? cleaned : cleaned.replace(SCRIPT, "");
	}
	const doc = new DOMParser().parseFromString(html, "text/html");
	const drop = doc.querySelectorAll(
		scripts ? "meta[http-equiv]" : "meta[http-equiv], script",
	);
	if (drop.length === 0) return html;
	for (const element of drop) element.remove();
	return doc.documentElement.outerHTML;
}

/**
 * The preview document: the locking CSP comes first, before anything the
 * model wrote — a script placed ahead of `<head>` must not run unlocked.
 */
export function previewDocument(html: string, scripts = false): string {
	const body = sanitizePreview(html, { scripts }).replace(
		/^\s*<!doctype[^>]*>/i,
		"",
	);
	return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">${body}`;
}

export type WebPreviewProps = ComponentProps<"div">;

export const WebPreview = ({ className, ...props }: WebPreviewProps) => (
	<div
		className={cn("flex size-full flex-col overflow-hidden bg-card", className)}
		{...props}
	/>
);

export type WebPreviewBodyProps = Omit<
	ComponentProps<"iframe">,
	"src" | "srcDoc" | "sandbox"
> & {
	html: string;
	title: string;
	/**
	 * Runs the page's scripts (`sandbox="allow-scripts"`). Only after the
	 * user chose it for this page — scripts can send data out (see above).
	 */
	allowScripts?: boolean;
};

export const WebPreviewBody = ({
	className,
	html,
	title,
	allowScripts = false,
	...props
}: WebPreviewBodyProps) => (
	<iframe
		className={cn("size-full flex-1 border-0 bg-white", className)}
		referrerPolicy="no-referrer"
		sandbox={allowScripts ? "allow-scripts" : ""}
		srcDoc={previewDocument(html, allowScripts)}
		title={title}
		{...props}
	/>
);
