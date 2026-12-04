"use client";

import {
	Button,
	cn,
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@fuutu/ui";
import { code } from "@streamdown/code";
import type { UIMessage } from "ai";
import { useTranslations } from "next-intl";
import type { ComponentProps, HTMLAttributes } from "react";
import { memo, useMemo } from "react";
import { Streamdown, type StreamdownTranslations } from "streamdown";

/*
 * Adapted from AI Elements `message` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui, no branch navigation, Streamdown
 * with the code plugin only (no CJK / math / mermaid), Tactile bubble.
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

export type MessageResponseProps = ComponentProps<typeof Streamdown>;

const streamdownPlugins = { code };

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

const MessageResponseInner = memo(
	({ className, ...props }: MessageResponseProps) => (
		<Streamdown
			className={cn(
				"size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
				className,
			)}
			plugins={streamdownPlugins}
			{...props}
		/>
	),
	(prevProps, nextProps) =>
		prevProps.children === nextProps.children &&
		nextProps.isAnimating === prevProps.isAnimating &&
		nextProps.translations === prevProps.translations,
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
