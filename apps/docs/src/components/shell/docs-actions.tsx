"use client";

import { Button } from "@fuutu/ui";
import { cn } from "@fuutu/utils/cn";
import type { DocsSlots } from "fumadocs-ui/layouts/docs";
import type { IconItemType, LinkItemType } from "fumadocs-ui/layouts/shared";
import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";

interface DocsActionsProps {
	slots: Pick<DocsSlots, "searchTrigger" | "languageSelect">;
	menuItems: LinkItemType[];
	/** Phones have a search button instead. */
	search?: boolean;
	className?: string;
}

export function DocsActions({
	slots,
	menuItems,
	search = false,
	className,
}: DocsActionsProps) {
	const { searchTrigger, languageSelect } = slots;
	const iconLinks = menuItems.filter(
		// A link without a label would have no accessible name.
		(item): item is IconItemType => item.type === "icon" && Boolean(item.label),
	);

	return (
		<div data-docs-top-bar className={cn("flex items-center gap-1", className)}>
			{search && searchTrigger ? (
				<searchTrigger.full
					hideIfDisabled
					className="me-1 h-9 w-full max-w-60 rounded-full bg-transparent ps-3"
				/>
			) : null}
			<ThemeToggle />
			{iconLinks.map((item) => (
				<Button
					key={item.url}
					asChild
					variant="ghost"
					size="icon"
					className="[&_svg]:size-4"
				>
					{item.external === false ? (
						<Link href={item.url} aria-label={item.label}>
							{item.icon}
						</Link>
					) : (
						<a
							href={item.url}
							target="_blank"
							rel="noreferrer noopener"
							aria-label={item.label}
						>
							{item.icon}
						</a>
					)}
				</Button>
			))}
			{languageSelect ? <languageSelect.root /> : null}
		</div>
	);
}
