"use client";

import { Button } from "@fuutu/ui";
import { cn } from "@fuutu/utils/cn";
import type { DocsSlots } from "fumadocs-ui/layouts/docs";
import type { IconItemType, LinkItemType } from "fumadocs-ui/layouts/shared";
import { Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";

/** Ghost icon toggle, as in the SaaS app's header. */
export function ThemeToggle() {
	const t = useTranslations("nav");
	const { resolvedTheme, setTheme } = useTheme();
	return (
		<Button
			variant="ghost"
			size="icon"
			onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
			aria-label={t("toggleTheme")}
		>
			<Sun className="size-4 dark:hidden" />
			<Moon className="hidden size-4 dark:block" />
		</Button>
	);
}

interface DocsActionsProps {
	/** The layout's slots (docs or home layout — both share these two). */
	slots: Pick<DocsSlots, "searchTrigger" | "languageSelect">;
	/** The layout's `menuItems`: its icon links (`githubUrl`, `links`). */
	menuItems: LinkItemType[];
	/** Lead with the full search field (desktop bar; phones have a search button). */
	search?: boolean;
	className?: string;
}

/**
 * The top bar's actions on the docs home and on every docs page, in one
 * order: search, theme toggle, the icon links (`baseOptions().githubUrl`
 * and any `links` of type `icon`), language. On phones the same row, minus
 * the search, sits in the menu.
 */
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
