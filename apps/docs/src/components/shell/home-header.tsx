"use client";

import { Button } from "@fuutu/ui";
import { cn } from "@fuutu/utils/cn";
import { useHomeLayout } from "fumadocs-ui/layouts/home";
import { Menu, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import { DocsActions } from "./docs-actions";

/**
 * The docs home's `slots.header`: the docs pages' top bar (`DocsHeader`) —
 * brand on the left, then search, theme, GitHub, language. Below `md` the
 * bar keeps brand, search and a menu button; the menu panel holds theme,
 * GitHub and language, as the docs pages' drawer does.
 */
export function HomeHeader({ className, ...props }: ComponentProps<"header">) {
	const { slots, menuItems } = useHomeLayout();
	const { navTitle: NavTitle, searchTrigger } = slots;
	const t = useTranslations("nav");
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLElement>(null);
	const panelId = useId();

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Element;
			// The language menu renders in a portal outside the header.
			if (ref.current?.contains(target) || target.closest('[role="menu"]')) {
				return;
			}
			setOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);

	return (
		<header
			id="nd-nav"
			ref={ref}
			{...props}
			className={cn(
				"sticky top-0 z-40 bg-background/80 backdrop-blur-sm",
				className,
			)}
		>
			<div className="mx-auto flex h-14 max-w-(--fd-layout-width) items-center gap-1 px-4 md:px-8">
				{NavTitle ? (
					<NavTitle className="me-auto flex items-center gap-2.5" />
				) : (
					<span className="me-auto" />
				)}
				<DocsActions
					slots={slots}
					menuItems={menuItems}
					search
					className="flex-1 justify-end max-md:hidden"
				/>
				{searchTrigger ? (
					<searchTrigger.sm
						hideIfDisabled
						className="size-10 rounded-full md:hidden"
					/>
				) : null}
				<Button
					variant="ghost"
					size="icon"
					className="md:hidden"
					aria-label={t("toggleMenu")}
					aria-expanded={open}
					aria-controls={panelId}
					onClick={() => setOpen((value) => !value)}
				>
					{open ? <X className="size-5" /> : <Menu className="size-5" />}
				</Button>
			</div>
			<div
				id={panelId}
				hidden={!open}
				className="absolute inset-x-0 top-full border-b bg-background px-4 pb-3 shadow-sm md:hidden"
			>
				<DocsActions
					slots={slots}
					menuItems={menuItems}
					className="justify-end"
				/>
			</div>
		</header>
	);
}
