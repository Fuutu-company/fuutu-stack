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

/** True inside a `PreviewFrame`: components skip side effects. */
export function useIsPreview(): boolean {
	return useContext(PreviewContext);
}

export function blockPreviewNavigation(event: MouseEvent<HTMLElement>): void {
	const target = event.target;
	if (target instanceof Element && target.closest("a[href]")) {
		event.preventDefault();
	}
}

export function blockPreviewSubmit(event: SyntheticEvent<HTMLElement>): void {
	event.preventDefault();
	event.stopPropagation();
}

/** An inert demo of real components; React events bubble through portals, so menus are covered. */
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
