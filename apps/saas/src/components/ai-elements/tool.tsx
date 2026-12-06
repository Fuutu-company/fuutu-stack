"use client";

import {
	Badge,
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
	cn,
} from "@fuutu/ui";
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import {
	CheckCircleIcon,
	ChevronDownIcon,
	CircleIcon,
	ClockIcon,
	Loader2Icon,
	WrenchIcon,
	XCircleIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { isValidElement, lazy, Suspense } from "react";

/** Shiki is heavy: the highlighter loads with the first tool card. */
const LazyCodeBlock = lazy(() =>
	import("./code-block").then((m) => ({ default: m.CodeBlock })),
);

function CodeBlock({ code, language }: { code: string; language: "json" }) {
	return (
		<Suspense
			fallback={
				<pre className="overflow-auto p-4 font-mono text-sm">{code}</pre>
			}
		>
			<LazyCodeBlock code={code} language={language} />
		</Suspense>
	);
}

/*
 * Adapted from AI Elements `tool` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui, translated labels (chat.tool.*),
 * semantic tokens instead of palette colors, reduced motion, the code
 * highlighter loaded lazily.
 */

export type ToolProps = ComponentProps<typeof Collapsible>;

export const Tool = ({ className, ...props }: ToolProps) => (
	<Collapsible
		className={cn(
			"group not-prose w-full rounded-xl border bg-card",
			className,
		)}
		{...props}
	/>
);

export type ToolPart = ToolUIPart | DynamicToolUIPart;

export type ToolHeaderProps = {
	title?: string;
	className?: string;
} & (
	| { type: ToolUIPart["type"]; state: ToolUIPart["state"]; toolName?: never }
	| {
			type: DynamicToolUIPart["type"];
			state: DynamicToolUIPart["state"];
			toolName: string;
	  }
);

const statusIcons: Record<ToolPart["state"], ReactNode> = {
	"approval-requested": <ClockIcon className="size-4 text-foreground" />,
	"approval-responded": (
		<CheckCircleIcon className="size-4 text-muted-foreground" />
	),
	"input-available": (
		<Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" />
	),
	"input-streaming": <CircleIcon className="size-4" />,
	"output-available": <CheckCircleIcon className="size-4 text-success" />,
	"output-denied": <XCircleIcon className="size-4 text-muted-foreground" />,
	"output-error": <XCircleIcon className="size-4 text-destructive" />,
};

export const ToolStatusBadge = ({ status }: { status: ToolPart["state"] }) => {
	const t = useTranslations("chat.tool.status");
	return (
		<Badge className="gap-1.5 rounded-full text-xs" variant="secondary">
			{statusIcons[status]}
			{t(status)}
		</Badge>
	);
};

export const ToolHeader = ({
	className,
	title,
	type,
	state,
	toolName,
	...props
}: ToolHeaderProps) => {
	const derivedName =
		type === "dynamic-tool" ? toolName : type.split("-").slice(1).join("-");

	return (
		<CollapsibleTrigger
			className={cn(
				"flex w-full items-center justify-between gap-4 p-3",
				className,
			)}
			{...props}
		>
			<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-left">
				<WrenchIcon className="size-4 shrink-0 text-muted-foreground" />
				<span className="font-medium text-sm">{title ?? derivedName}</span>
				<ToolStatusBadge status={state} />
			</div>
			<ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
		</CollapsibleTrigger>
	);
};

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>;

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
	<CollapsibleContent
		className={cn(
			"data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 space-y-4 p-4 text-popover-foreground outline-none data-[state=closed]:animate-out data-[state=open]:animate-in motion-reduce:animate-none",
			className,
		)}
		{...props}
	/>
);

export type ToolInputProps = ComponentProps<"div"> & {
	input: ToolPart["input"];
};

export const ToolInput = ({ className, input, ...props }: ToolInputProps) => {
	const t = useTranslations("chat.tool");
	return (
		<div className={cn("space-y-2 overflow-hidden", className)} {...props}>
			<h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
				{t("parameters")}
			</h4>
			<div className="rounded-md bg-muted/50">
				<CodeBlock code={JSON.stringify(input, null, 2)} language="json" />
			</div>
		</div>
	);
};

export type ToolOutputProps = ComponentProps<"div"> & {
	output: ToolPart["output"];
	errorText: ToolPart["errorText"];
};

export const ToolOutput = ({
	className,
	output,
	errorText,
	...props
}: ToolOutputProps) => {
	const t = useTranslations("chat.tool");
	if (!(output || errorText)) {
		return null;
	}

	let Output = <div>{output as ReactNode}</div>;

	if (typeof output === "object" && !isValidElement(output)) {
		Output = (
			<CodeBlock code={JSON.stringify(output, null, 2)} language="json" />
		);
	} else if (typeof output === "string") {
		Output = <CodeBlock code={output} language="json" />;
	}

	return (
		<div className={cn("space-y-2", className)} {...props}>
			<h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
				{errorText ? t("error") : t("result")}
			</h4>
			<div
				className={cn(
					"overflow-x-auto rounded-md text-xs [&_table]:w-full",
					errorText
						? "bg-destructive/10 text-destructive"
						: "bg-muted/50 text-foreground",
				)}
			>
				{errorText && <div>{errorText}</div>}
				{Output}
			</div>
		</div>
	);
};
