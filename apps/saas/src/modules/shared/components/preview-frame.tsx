"use client";

import { cn } from "@fuutu/utils/cn";
import {
	type ComponentProps,
	createContext,
	type MouseEvent,
	type SyntheticEvent,
	useContext,
} from "react";

const PreviewContext = createContext(false);

/**
 * True inside a `PreviewFrame`: the component is a demo of itself (the
 * `/design` page). Components skip their side effects — sign-in, sign-out,
 * switching org, locale or theme — when this is set.
 */
export function useIsPreview(): boolean {
	return useContext(PreviewContext);
}

/** Link clicks inside a preview never navigate (portalled menus included). */
export function blockPreviewNavigation(event: MouseEvent<HTMLElement>): void {
	const target = event.target;
	if (target instanceof Element && target.closest("a[href]")) {
		event.preventDefault();
	}
}

/** Forms inside a preview never submit, and their submit handlers never run. */
export function blockPreviewSubmit(event: SyntheticEvent<HTMLElement>): void {
	event.preventDefault();
	event.stopPropagation();
}

/**
 * Renders real app components as an inert demo: links do not navigate,
 * forms do not submit and `useIsPreview()` turns off the remaining actions.
 * React events bubble through portals, so menus opened from inside the frame
 * are covered too.
 */
export function PreviewFrame({
	className,
	children,
	...props
}: ComponentProps<"div">) {
	return (
		<PreviewContext.Provider value={true}>
			<div
				data-preview-frame=""
				onClickCapture={blockPreviewNavigation}
				onSubmitCapture={blockPreviewSubmit}
				className={cn("relative", className)}
				{...props}
			>
				{children}
			</div>
		</PreviewContext.Provider>
	);
}
