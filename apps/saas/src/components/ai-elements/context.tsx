"use client";

import { cn, Tooltip, TooltipContent, TooltipTrigger } from "@fuutu/ui";
import type { ComponentProps } from "react";

/*
 * Adapted from AI Elements `context` (vercel/ai-elements, Apache-2.0).
 * Kit changes: a tooltip instead of hover-card, no `tokenlens` cost
 * lookup (prices differ per provider and plan — the kit meters credits,
 * not dollars), translated labels from the caller, a CSS ring.
 */

export type ContextProps = Omit<ComponentProps<"button">, "children"> & {
	/** Tokens in use (the last reply's prompt + answer). */
	usedTokens: number;
	/** The model's context window. */
	maxTokens: number;
	inputTokens?: number;
	outputTokens?: number;
	labels: {
		/** e.g. "Context: 12% used" — the button's accessible name. */
		trigger: string;
		title: string;
		input: string;
		output: string;
	};
	locale: string;
};

const RING = 2 * Math.PI * 7;

/** A ring that fills with the context in use; details on hover / focus. */
export const Context = ({
	usedTokens,
	maxTokens,
	inputTokens,
	outputTokens,
	labels,
	locale,
	className,
	...props
}: ContextProps) => {
	const ratio = maxTokens > 0 ? Math.min(1, usedTokens / maxTokens) : 0;
	const format = new Intl.NumberFormat(locale, { notation: "compact" });
	const percent = new Intl.NumberFormat(locale, {
		style: "percent",
		maximumFractionDigits: 1,
	}).format(ratio);
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					aria-label={labels.trigger}
					className={cn(
						"inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-muted-foreground text-xs tabular-nums transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
						className,
					)}
					type="button"
					{...props}
				>
					<svg aria-hidden className="size-4 -rotate-90" viewBox="0 0 16 16">
						<circle
							className="stroke-border"
							cx="8"
							cy="8"
							fill="none"
							r="7"
							strokeWidth="2"
						/>
						<circle
							className={cn(
								"transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none",
								ratio > 0.9 ? "stroke-destructive" : "stroke-primary",
							)}
							cx="8"
							cy="8"
							fill="none"
							r="7"
							strokeDasharray={RING}
							strokeDashoffset={RING * (1 - ratio)}
							strokeLinecap="round"
							strokeWidth="2"
						/>
					</svg>
					<span className="hidden sm:inline">{percent}</span>
				</button>
			</TooltipTrigger>
			<TooltipContent className="w-56 space-y-2 p-3" side="top">
				<div className="flex items-baseline justify-between gap-2">
					<span className="font-medium">{labels.title}</span>
					<span className="tabular-nums">
						{format.format(usedTokens)} / {format.format(maxTokens)}
					</span>
				</div>
				<div className="h-1.5 overflow-hidden rounded-full bg-primary-foreground/20">
					<div
						className="h-full rounded-full bg-primary-foreground"
						style={{ width: `${ratio * 100}%` }}
					/>
				</div>
				<div className="flex justify-between gap-2 opacity-80">
					<span>{labels.input}</span>
					<span className="tabular-nums">
						{format.format(inputTokens ?? 0)}
					</span>
				</div>
				<div className="flex justify-between gap-2 opacity-80">
					<span>{labels.output}</span>
					<span className="tabular-nums">
						{format.format(outputTokens ?? 0)}
					</span>
				</div>
			</TooltipContent>
		</Tooltip>
	);
};
