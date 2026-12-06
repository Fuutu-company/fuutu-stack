"use client";

import {
	Button,
	cn,
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@fuutu/ui";
import type { UIMessage } from "ai";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps, HTMLAttributes, ReactNode } from "react";
import { lazy, memo, Suspense, useMemo } from "react";
import type { Streamdown, StreamdownTranslations } from "streamdown";
import type { InlineCitationSource } from "./inline-citation";

/*
 * Adapted from AI Elements `message` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui, a branch selector driven by the
 * caller (MessageBranchSelector) instead of the branch context, Tactile
 * bubble; the markdown renderer (./markdown: Streamdown with the code
 * plugin only, no remote images, no raw HTML) is loaded lazily.
 */

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
	from: UIMessage["role"];
};

export const Message = ({ className, from, ...props }: MessageProps) => (
	<div
		className={cn(
			"group flex w-full max-w-[95%] flex-col gap-2 sm:max-w-[85%] [&.is-assistant]:max-w-full",
			from === "user" ? "is-user ml-auto justify-end" : "is-assistant",
			className,
		)}
		{...props}
	/>
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({
	children,
	className,
	...props
}: MessageContentProps) => (
	<div
		className={cn(
			"flex w-fit min-w-0 max-w-full flex-col gap-2 overflow-hidden text-sm",
			"group-[.is-user]:ml-auto group-[.is-user]:rounded-2xl group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground",
			"group-[.is-assistant]:w-full group-[.is-assistant]:text-foreground",
			className,
		)}
		{...props}
	>
		{children}
	</div>
);

export type MessageActionsProps = ComponentProps<"div">;

export const MessageActions = ({
	className,
	children,
	...props
}: MessageActionsProps) => (
	<div className={cn("flex items-center gap-1", className)} {...props}>
		{children}
	</div>
);

export type MessageActionProps = ComponentProps<typeof Button> & {
	tooltip?: string;
	label?: string;
};

export const MessageAction = ({
	tooltip,
	children,
	label,
	variant = "ghost",
	size = "icon-sm",
	...props
}: MessageActionProps) => {
	const button = (
		<Button size={size} type="button" variant={variant} {...props}>
			{children}
			<span className="sr-only">{label || tooltip}</span>
		</Button>
	);

	if (tooltip) {
		return (
			<TooltipProvider>
				<Tooltip>
					<TooltipTrigger asChild>{button}</TooltipTrigger>
					<TooltipContent>
						<p>{tooltip}</p>
					</TooltipContent>
				</Tooltip>
			</TooltipProvider>
		);
	}

	return button;
};

export type MessageResponseProps = ComponentProps<typeof Streamdown> & {
	/** Sources the reply cites as `[n]` — rendered as inline citations. */
	citations?: InlineCitationSource[];
};

/** The markdown renderer (Streamdown + Shiki) — loaded with the first reply. */
const LazyMarkdown = lazy(() => import("./markdown"));

const MARKDOWN_KEYS = [
	"close",
	"copied",
	"copyCode",
	"copyLink",
	"copyTable",
	"copyTableAsCsv",
	"copyTableAsMarkdown",
	"copyTableAsTsv",
	"downloadFile",
	"downloadImage",
	"downloadTable",
	"downloadTableAsCsv",
	"downloadTableAsMarkdown",
	"exitFullscreen",
	"externalLinkWarning",
	"imageNotAvailable",
	"openExternalLink",
	"openLink",
	"viewFullscreen",
] as const satisfies readonly (keyof StreamdownTranslations)[];

/** Streamdown's own control labels from `chat.markdown.*`. */
export function useStreamdownTranslations(): Partial<StreamdownTranslations> {
	const t = useTranslations("chat.markdown");
	return useMemo(
		() => Object.fromEntries(MARKDOWN_KEYS.map((key) => [key, t(key)])),
		[t],
	);
}

/** Plain text while the renderer loads — no layout jump, nothing lost. */
export function MarkdownFallback({ children }: { children?: ReactNode }) {
	return <div className="whitespace-pre-wrap">{children}</div>;
}

const MessageResponseInner = memo(
	(props: MessageResponseProps) => (
		<Suspense fallback={<MarkdownFallback>{props.children}</MarkdownFallback>}>
			<LazyMarkdown {...props} />
		</Suspense>
	),
	(prevProps, nextProps) =>
		prevProps.children === nextProps.children &&
		nextProps.isAnimating === prevProps.isAnimating &&
		nextProps.translations === prevProps.translations &&
		nextProps.citations === prevProps.citations,
);

export const MessageResponse = (props: MessageResponseProps) => {
	const translations = useStreamdownTranslations();
	return <MessageResponseInner translations={translations} {...props} />;
};

MessageResponseInner.displayName = "MessageResponse";

export type MessageToolbarProps = ComponentProps<"div">;

export const MessageToolbar = ({
	className,
	children,
	...props
}: MessageToolbarProps) => (
	<div
		className={cn(
			"mt-4 flex w-full items-center justify-between gap-4",
			className,
		)}
		{...props}
	>
		{children}
	</div>
);

export type MessageBranchSelectorProps = ComponentProps<"div"> & {
	/** 0-based index of the shown branch. */
	index: number;
	total: number;
	onBranchChange: (index: number) => void;
	labels: { previous: string; next: string; position: string };
};

/** ‹ 2 / 3 › — switches between versions of a reply. */
export const MessageBranchSelector = ({
	index,
	total,
	onBranchChange,
	labels,
	className,
	...props
}: MessageBranchSelectorProps) => (
	<div
		className={cn(
			"flex items-center gap-0.5 text-muted-foreground text-xs",
			className,
		)}
		{...props}
	>
		<Button
			aria-label={labels.previous}
			disabled={index === 0}
			onClick={() => onBranchChange(index - 1)}
			size="icon-xs"
			type="button"
			variant="ghost"
		>
			<ChevronLeftIcon />
		</Button>
		<span aria-hidden className="tabular-nums">
			{index + 1}/{total}
		</span>
		<span className="sr-only">{labels.position}</span>
		<Button
			aria-label={labels.next}
			disabled={index === total - 1}
			onClick={() => onBranchChange(index + 1)}
			size="icon-xs"
			type="button"
			variant="ghost"
		>
			<ChevronRightIcon />
		</Button>
	</div>
);
