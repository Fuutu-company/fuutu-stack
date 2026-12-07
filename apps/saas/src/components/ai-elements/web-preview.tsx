"use client";

import { cn } from "@fuutu/ui";
import type { ComponentProps } from "react";

/*
 * Adapted from AI Elements `web-preview` (vercel/ai-elements, Apache-2.0).
 * Model-written HTML via `srcDoc` only, sandboxed WITHOUT `allow-same-origin`
 * and behind a CSP. The CSP does not stop navigation (`location = …`) or
 * WebRTC, so scripts are off by default and `<meta http-equiv>` is stripped;
 * `allowScripts` only after an explicit, warned user action.
 */

/** CSP of the preview document: inline code and data: media only. */
const PREVIEW_CSP =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";

/** Regex fallback outside a browser. */
const META_HTTP_EQUIV = /<meta\b[^>]*\bhttp-equiv\b[^>]*>/gi;
const SCRIPT = /<script\b[\s\S]*?<\/script\s*>/gi;

/**
 * Drops `<meta http-equiv>` (a refresh navigates without script and can carry
 * data in its URL) and, for the static preview, `<script>` elements.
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

/** The locking CSP comes first: a script ahead of `<head>` must not run unlocked. */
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
	/** Only after the user chose it for this page: scripts can send data out. */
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
