"use client";

import type * as React from "react";

import { cn } from "../lib/utils";

/** Input types that open a native date or time picker. */
const PICKER_TYPES = new Set([
	"date",
	"datetime-local",
	"month",
	"week",
	"time",
]);

/**
 * Picker variant. `block` lets the browser's edit container fill the field; the
 * picker indicator then stretches over the empty area right of the segments
 * (`flex-1`), so a click anywhere but on a segment opens the picker, and its
 * icon (a masked token color) sits at the right edge.
 * `color-scheme` keeps the native popup in step with light / dark.
 */
const PICKER_CLASSES = cn(
	"scheme-light dark:scheme-dark block",
	"[&::-webkit-calendar-picker-indicator]:flex-1 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:bg-muted-foreground [&::-webkit-calendar-picker-indicator]:bg-none",
	"hover:[&::-webkit-calendar-picker-indicator]:bg-foreground",
);

/** Lucide calendar for the date types. */
const CALENDAR_ICON =
	"[&::-webkit-calendar-picker-indicator]:[mask:url(data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27M8%202v4%27%2F%3E%3Cpath%20d%3D%27M16%202v4%27%2F%3E%3Crect%20width%3D%2718%27%20height%3D%2718%27%20x%3D%273%27%20y%3D%274%27%20rx%3D%272%27%2F%3E%3Cpath%20d%3D%27M3%2010h18%27%2F%3E%3C%2Fsvg%3E)_no-repeat_right_center/1rem_1rem]";

/** Lucide clock for `time`. */
const CLOCK_ICON =
	"[&::-webkit-calendar-picker-indicator]:[mask:url(data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Ccircle%20cx%3D%2712%27%20cy%3D%2712%27%20r%3D%2710%27%2F%3E%3Cpath%20d%3D%27M12%206v6l4%202%27%2F%3E%3C%2Fsvg%3E)_no-repeat_right_center/1rem_1rem]";

type PickerClick = Pick<
	React.MouseEvent<HTMLInputElement>,
	"currentTarget" | "clientX" | "clientY"
>;

/**
 * Opens the date picker for a click on the field's padding or border — the
 * ring around the segments and the stretched indicator, which the browser
 * itself ignores. Clicks inside the content box stay with the browser, so
 * the segments remain editable.
 */
export function openPickerFromPadding({
	currentTarget: input,
	clientX,
	clientY,
}: PickerClick): void {
	if (input.disabled || input.readOnly) return;
	const rect = input.getBoundingClientRect();
	const style = window.getComputedStyle(input);
	const px = (value: string) => Number.parseFloat(value) || 0;
	const left = rect.left + px(style.borderLeftWidth) + px(style.paddingLeft);
	const right =
		rect.right - px(style.borderRightWidth) - px(style.paddingRight);
	const top = rect.top + px(style.borderTopWidth) + px(style.paddingTop);
	const bottom =
		rect.bottom - px(style.borderBottomWidth) - px(style.paddingBottom);
	const inContent =
		clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
	if (inContent) return;
	try {
		input.showPicker();
	} catch {
		// No picker support or no user activation — the field still works by typing.
	}
}

function Input({
	className,
	type,
	onClick,
	...props
}: React.ComponentProps<"input">) {
	const picker = type !== undefined && PICKER_TYPES.has(type);
	return (
		<input
			type={type}
			data-slot="input"
			className={cn(
				"flex h-10 w-full min-w-0 rounded-md border border-input bg-card px-3.5 py-1 text-base shadow-xs outline-none transition-[color,box-shadow] selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:font-medium file:text-foreground file:text-sm placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30",
				"focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
				"aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
				picker && PICKER_CLASSES,
				picker && (type === "time" ? CLOCK_ICON : CALENDAR_ICON),
				className,
			)}
			onClick={
				picker
					? (event) => {
							onClick?.(event);
							if (!event.defaultPrevented) openPickerFromPadding(event);
						}
					: onClick
			}
			{...props}
		/>
	);
}

export { Input };
