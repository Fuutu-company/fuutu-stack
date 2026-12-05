"use client";

import { cn } from "@fuutu/ui";
import { SearchIcon } from "lucide-react";
import {
	type ComponentProps,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";

/*
 * A minimal command palette for the chat's model selector and chat
 * search — the kit's stand-in for shadcn `command` (cmdk is not a kit
 * dependency). Combobox pattern: focus stays in the input, ↑ ↓ PgUp PgDn
 * move the active option (aria-activedescendant), Enter picks it.
 */

export type CommandNavigation = {
	listId: string;
	activeIndex: number;
	setActiveIndex: (index: number) => void;
	optionId: (index: number) => string;
	onInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
};

/** Keyboard navigation over `count` options; Enter calls `onPick(index)`. */
export function useCommandNavigation(
	count: number,
	onPick: (index: number) => void,
): CommandNavigation {
	const listId = useId();
	const [activeIndex, setActiveIndex] = useState(0);
	const onPickRef = useRef(onPick);
	onPickRef.current = onPick;

	useEffect(() => {
		setActiveIndex((index) => Math.min(index, Math.max(0, count - 1)));
	}, [count]);

	const optionId = useCallback(
		(index: number) => `${listId}-option-${index}`,
		[listId],
	);

	// Keep the active option in view.
	useEffect(() => {
		document
			.getElementById(optionId(activeIndex))
			?.scrollIntoView({ block: "nearest" });
	}, [activeIndex, optionId]);

	const onInputKeyDown = useCallback(
		(event: KeyboardEvent<HTMLInputElement>) => {
			if (count === 0) return;
			const moves: Record<string, (i: number) => number> = {
				ArrowDown: (i) => (i + 1) % count,
				ArrowUp: (i) => (i - 1 + count) % count,
				PageDown: () => count - 1,
				PageUp: () => 0,
			};
			const move = moves[event.key];
			if (move) {
				event.preventDefault();
				setActiveIndex(move);
			} else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
				event.preventDefault();
				setActiveIndex((i) => {
					onPickRef.current(i);
					return i;
				});
			}
		},
		[count],
	);

	return { listId, activeIndex, setActiveIndex, optionId, onInputKeyDown };
}

export type CommandInputProps = ComponentProps<"input"> & {
	nav: CommandNavigation;
};

export const CommandInput = ({
	nav,
	className,
	onKeyDown,
	...props
}: CommandInputProps) => (
	<div className="flex items-center gap-2 border-b px-4">
		<SearchIcon className="size-4 shrink-0 text-muted-foreground" />
		<input
			aria-activedescendant={nav.optionId(nav.activeIndex)}
			aria-autocomplete="list"
			aria-controls={nav.listId}
			aria-expanded
			autoComplete="off"
			className={cn(
				"h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground",
				className,
			)}
			onKeyDown={(event) => {
				onKeyDown?.(event);
				if (!event.defaultPrevented) nav.onInputKeyDown(event);
			}}
			role="combobox"
			spellCheck={false}
			type="text"
			{...props}
		/>
	</div>
);

export type CommandListProps = ComponentProps<"div"> & {
	nav: CommandNavigation;
	label: string;
};

export const CommandList = ({
	nav,
	label,
	className,
	...props
}: CommandListProps) => (
	<div
		aria-label={label}
		className={cn(
			"scrollbar-soft max-h-[min(24rem,60dvh)] overflow-y-auto p-2",
			className,
		)}
		id={nav.listId}
		role="listbox"
		{...props}
	/>
);

export type CommandGroupProps = ComponentProps<"div"> & { heading: string };

export const CommandGroup = ({
	heading,
	className,
	children,
	...props
}: CommandGroupProps) => {
	const id = useId();
	return (
		// biome-ignore lint/a11y/useSemanticElements: an option group inside a listbox (ARIA combobox pattern)
		<div
			aria-labelledby={id}
			className={cn("pb-1", className)}
			role="group"
			{...props}
		>
			<div
				className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs"
				id={id}
			>
				{heading}
			</div>
			{children}
		</div>
	);
};

export type CommandItemProps = ComponentProps<"div"> & {
	nav: CommandNavigation;
	index: number;
	onPick: () => void;
	selected?: boolean;
};

export const CommandItem = ({
	nav,
	index,
	onPick,
	selected,
	className,
	...props
}: CommandItemProps) => {
	const active = nav.activeIndex === index;
	return (
		// Combobox options: the input owns focus and the keyboard (↑ ↓ Enter).
		// biome-ignore lint/a11y/useKeyWithClickEvents: keyboard handled by the combobox input
		<div
			aria-selected={selected ?? active}
			className={cn(
				"group/item flex cursor-pointer select-none items-center gap-3 rounded-xl px-3 py-2 text-sm outline-none",
				active && "bg-accent text-accent-foreground",
				className,
			)}
			data-active={active ? "" : undefined}
			id={nav.optionId(index)}
			onClick={onPick}
			onMouseMove={() => {
				if (!active) nav.setActiveIndex(index);
			}}
			role="option"
			tabIndex={-1}
			{...props}
		/>
	);
};

export const CommandEmpty = ({ className, ...props }: ComponentProps<"p">) => (
	<p
		className={cn(
			"px-3 py-8 text-center text-muted-foreground text-sm",
			className,
		)}
		{...props}
	/>
);
