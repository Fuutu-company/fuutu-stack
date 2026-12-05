"use client";

import { cn } from "@fuutu/ui";
import type { ComponentProps } from "react";

/*
 * Adapted from AI Elements `web-preview` (vercel/ai-elements, Apache-2.0).
 * Kit changes: renders model-written HTML from `srcDoc` only — never a
 * URL — in a sandbox WITHOUT `allow-same-origin` (the page cannot reach
 * the app's cookies, storage or DOM) and behind a CSP that blocks every
 * network request (no data exfiltration, no remote scripts or images).
 * No navigation bar or console: there is nothing to navigate to.
 */

/** CSP of the preview document: inline code and data: media only. */
const PREVIEW_CSP =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";

/**
 * The preview document: the locking CSP comes first, before anything the
 * model wrote — a script placed ahead of `<head>` must not run unlocked.
 */
export function previewDocument(html: string): string {
	const body = html.replace(/^\s*<!doctype[^>]*>/i, "");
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
};

export const WebPreviewBody = ({
	className,
	html,
	title,
	...props
}: WebPreviewBodyProps) => (
	<iframe
		className={cn("size-full flex-1 border-0 bg-white", className)}
		referrerPolicy="no-referrer"
		sandbox="allow-scripts"
		srcDoc={previewDocument(html)}
		title={title}
		{...props}
	/>
);
