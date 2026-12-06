"use client";

import { Button, cn } from "@fuutu/ui";
import { PauseIcon, PlayIcon, SquareIcon, Volume2Icon } from "lucide-react";
import type { ComponentProps } from "react";

/*
 * Adapted from AI Elements `audio-player` (vercel/ai-elements, Apache-2.0).
 * Kit changes: no media-chrome — a compact player for speech synthesis
 * (read aloud): play / pause, stop and a progress bar, translated labels.
 */

export type AudioPlayerProps = Omit<ComponentProps<"section">, "children"> & {
	paused: boolean;
	/** 0–1. */
	progress: number;
	onPause: () => void;
	onResume: () => void;
	onStop: () => void;
	labels: { title: string; pause: string; resume: string; stop: string };
};

export const AudioPlayer = ({
	paused,
	progress,
	onPause,
	onResume,
	onStop,
	labels,
	className,
	...props
}: AudioPlayerProps) => (
	<section
		aria-label={labels.title}
		className={cn(
			"flex w-full max-w-sm items-center gap-2 rounded-full border bg-card py-1 pr-1 pl-3 text-muted-foreground text-xs",
			className,
		)}
		{...props}
	>
		<Volume2Icon className="size-3.5 shrink-0 text-foreground" />
		<div
			aria-valuemax={100}
			aria-valuemin={0}
			aria-valuenow={Math.round(progress * 100)}
			className="h-1 flex-1 overflow-hidden rounded-full bg-muted"
			role="progressbar"
		>
			<div
				className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
				style={{ width: `${progress * 100}%` }}
			/>
		</div>
		<Button
			aria-label={paused ? labels.resume : labels.pause}
			onClick={paused ? onResume : onPause}
			size="icon-xs"
			type="button"
			variant="ghost"
		>
			{paused ? <PlayIcon /> : <PauseIcon />}
		</Button>
		<Button
			aria-label={labels.stop}
			onClick={onStop}
			size="icon-xs"
			type="button"
			variant="ghost"
		>
			<SquareIcon className="fill-current" />
		</Button>
	</section>
);
