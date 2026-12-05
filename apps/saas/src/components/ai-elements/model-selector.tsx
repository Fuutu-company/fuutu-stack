"use client";

import {
	cn,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@fuutu/ui";
import { CheckIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useMemo, useState } from "react";
import {
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	useCommandNavigation,
} from "./command";

/*
 * Adapted from AI Elements `model-selector` (vercel/ai-elements, Apache-2.0).
 * Kit changes: Dialog from @fuutu/ui with the kit's command palette
 * (./command) instead of cmdk; provider logos are initials (no remote
 * images from models.dev); the caller passes translated labels.
 */

export type ModelSelectorModel = {
	id: string;
	name: string;
	/** Group heading, e.g. the provider ("OpenRouter", "Demo"). */
	group: string;
	/** Small badges after the name ("Reasoning", "Vision"). */
	badges?: string[];
	description?: string;
};

export const ModelSelectorLogo = ({
	name,
	className,
	...props
}: ComponentProps<"span"> & { name: string }) => (
	<span
		aria-hidden
		className={cn(
			"flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted font-semibold text-[11px] text-muted-foreground uppercase",
			className,
		)}
		{...props}
	>
		{name
			.replace(/[^\p{L}\p{N} ]/gu, "")
			.split(" ")
			.slice(0, 2)
			.map((word) => word[0])
			.join("")}
	</span>
);

export type ModelSelectorProps = {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	models: ModelSelectorModel[];
	value: string;
	onValueChange: (id: string) => void;
	labels: {
		title: string;
		description: string;
		search: string;
		empty: string;
		close: string;
	};
	children?: ReactNode;
};

/** A searchable model list in a dialog, grouped by provider. */
export const ModelSelector = ({
	open,
	onOpenChange,
	models,
	value,
	onValueChange,
	labels,
}: ModelSelectorProps) => {
	const [query, setQuery] = useState("");
	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return q
			? models.filter((m) =>
					`${m.name} ${m.id} ${m.group}`.toLowerCase().includes(q),
				)
			: models;
	}, [models, query]);
	const groups = useMemo(() => {
		const byGroup = new Map<string, ModelSelectorModel[]>();
		for (const model of filtered) {
			byGroup.set(model.group, [...(byGroup.get(model.group) ?? []), model]);
		}
		return [...byGroup];
	}, [filtered]);

	const pick = (index: number) => {
		const model = filtered[index];
		if (!model) return;
		onValueChange(model.id);
		onOpenChange(false);
	};
	const nav = useCommandNavigation(filtered.length, pick);

	let index = -1;
	return (
		<Dialog
			onOpenChange={(next) => {
				if (next) {
					setQuery("");
					nav.setActiveIndex(
						Math.max(
							0,
							models.findIndex((m) => m.id === value),
						),
					);
				}
				onOpenChange(next);
			}}
			open={open}
		>
			<DialogContent
				className="gap-0 overflow-hidden p-0 sm:max-w-md"
				closeLabel={labels.close}
			>
				<DialogTitle className="sr-only">{labels.title}</DialogTitle>
				<DialogDescription className="sr-only">
					{labels.description}
				</DialogDescription>
				<CommandInput
					aria-label={labels.search}
					nav={nav}
					onChange={(e) => {
						setQuery(e.currentTarget.value);
						nav.setActiveIndex(0);
					}}
					placeholder={labels.search}
					value={query}
				/>
				<CommandList label={labels.title} nav={nav}>
					{filtered.length === 0 ? (
						<CommandEmpty>{labels.empty}</CommandEmpty>
					) : (
						groups.map(([group, items]) => (
							<CommandGroup heading={group} key={group}>
								{items.map((model) => {
									index += 1;
									const i = index;
									const selected = model.id === value;
									return (
										<CommandItem
											index={i}
											key={model.id}
											nav={nav}
											onPick={() => pick(i)}
										>
											<ModelSelectorLogo name={model.name} />
											<span className="min-w-0 flex-1">
												<span className="flex flex-wrap items-center gap-1.5">
													<span className="truncate font-medium">
														{model.name}
													</span>
													{model.badges?.map((badge) => (
														<span
															className="rounded-full bg-muted px-1.5 py-px text-[10px] text-muted-foreground"
															key={badge}
														>
															{badge}
														</span>
													))}
												</span>
												{model.description ? (
													<span className="block truncate text-muted-foreground text-xs">
														{model.description}
													</span>
												) : null}
											</span>
											{selected ? (
												<CheckIcon className="size-4 shrink-0" />
											) : null}
										</CommandItem>
									);
								})}
							</CommandGroup>
						))
					)}
				</CommandList>
			</DialogContent>
		</Dialog>
	);
};
