"use client";

import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as React from "react";

import { cn } from "../lib/utils";

const Tabs = TabsPrimitive.Root;

/**
 * The active tab's pill slides to the new tab on the soft spring instead of
 * jumping. The list measures the active trigger and moves one indicator
 * (`--tab-x`, `--tab-w`); until it has measured (server render, no JS) the
 * active trigger paints its own background, so nothing is missing at first
 * paint. Reduced motion: the pill moves without animating.
 */
function TabsList({
	className,
	children,
	...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
	const ref = React.useRef<HTMLDivElement>(null);
	const [indicator, setIndicator] = React.useState<"off" | "placed" | "ready">(
		"off",
	);

	React.useLayoutEffect(() => {
		const list = ref.current;
		if (!list) return;
		const place = () => {
			const active = list.querySelector<HTMLElement>(
				'[role="tab"][data-state="active"]',
			);
			if (!active) return;
			list.style.setProperty("--tab-x", `${active.offsetLeft}px`);
			list.style.setProperty("--tab-y", `${active.offsetTop}px`);
			list.style.setProperty("--tab-w", `${active.offsetWidth}px`);
			list.style.setProperty("--tab-h", `${active.offsetHeight}px`);
			// First placement without a transition, then animate from there.
			setIndicator((s) => (s === "off" ? "placed" : s));
		};
		place();
		const frame = requestAnimationFrame(() =>
			setIndicator((s) => (s === "placed" ? "ready" : s)),
		);
		const mutations = new MutationObserver(place);
		mutations.observe(list, {
			subtree: true,
			attributes: true,
			attributeFilter: ["data-state"],
		});
		const resize = new ResizeObserver(place);
		resize.observe(list);
		return () => {
			cancelAnimationFrame(frame);
			mutations.disconnect();
			resize.disconnect();
		};
	}, []);

	return (
		<TabsPrimitive.List
			ref={ref}
			data-slot="tabs-list"
			data-indicator={indicator}
			className={cn(
				"group/tabs relative isolate inline-flex h-9 items-center justify-center rounded-full bg-muted p-1 text-muted-foreground",
				className,
			)}
			{...props}
		>
			{indicator !== "off" && (
				<span
					aria-hidden="true"
					data-slot="tabs-indicator"
					className={cn(
						"pointer-events-none absolute top-0 left-0 -z-10 h-(--tab-h) w-(--tab-w) translate-x-(--tab-x) translate-y-(--tab-y) rounded-full bg-background shadow",
						indicator === "ready" &&
							"transition-[translate,width,height] duration-(--duration-spring) ease-spring",
					)}
				/>
			)}
			{children}
		</TabsPrimitive.List>
	);
}

function TabsTrigger({
	className,
	...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
	return (
		<TabsPrimitive.Trigger
			data-slot="tabs-trigger"
			className={cn(
				"inline-flex items-center justify-center whitespace-nowrap rounded-full px-3 py-1 font-medium text-sm ring-offset-background transition-[color,background-color,box-shadow] duration-(--duration-base) ease-standard focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow group-data-[indicator=placed]/tabs:data-[state=active]:bg-transparent group-data-[indicator=ready]/tabs:data-[state=active]:bg-transparent group-data-[indicator=placed]/tabs:data-[state=active]:shadow-none group-data-[indicator=ready]/tabs:data-[state=active]:shadow-none",
				className,
			)}
			{...props}
		/>
	);
}

function TabsContent({
	className,
	...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
	return (
		<TabsPrimitive.Content
			data-slot="tabs-content"
			className={cn(
				"mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
				className,
			)}
			{...props}
		/>
	);
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
