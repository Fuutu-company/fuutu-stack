"use client";

import { cn } from "@fuutu/utils/cn";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from "./dropdown-menu";

export interface LocaleSwitcherOption {
	/** Locale code, e.g. `de`; shown uppercase on the trigger. */
	value: string;
	/** Language name in its own language, e.g. `Deutsch`. */
	label: string;
	/** Flag or other mark, from the app (`@fuutu/ui` ships no flag set). */
	icon?: ReactNode;
}

export interface LocaleSwitcherProps {
	locales: readonly LocaleSwitcherOption[];
	/** The active locale code. */
	current: string;
	/** Called with a different locale code; the app switches (cookie, URL, …). */
	onSelect: (locale: string) => void;
	labels: {
		/** Accessible name of the trigger, from the app's translations. */
		trigger: string;
	};
	/** True while the app switches: the trigger is disabled. */
	pending?: boolean;
	align?: "start" | "center" | "end";
	className?: string;
}

/**
 * The language menu of every app (SaaS header and sidebar, marketing navbar,
 * docs shell), in the theme toggle's family: a ghost pill with the flag and
 * the uppercase code, opening a menu of languages with the active one
 * checked. Presentational only — each app keeps its own switching mechanism
 * (cookie + reload in SaaS, locale-prefixed URL in marketing and docs).
 * Renders nothing with fewer than two locales.
 */
export function LocaleSwitcher({
	locales,
	current,
	onSelect,
	labels,
	pending = false,
	align = "end",
	className,
}: LocaleSwitcherProps) {
	if (locales.length < 2) return null;
	const active = locales.find((locale) => locale.value === current);

	return (
		<DropdownMenu modal={false}>
			<DropdownMenuTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					disabled={pending}
					aria-label={labels.trigger}
					className={cn("gap-1.5 px-3", className)}
				>
					{active?.icon}
					<span className="font-semibold text-xs uppercase">{current}</span>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align={align}
				className="min-w-44 motion-reduce:animate-none"
			>
				<DropdownMenuPrimitive.RadioGroup
					value={current}
					onValueChange={(next) => {
						if (next !== current) onSelect(next);
					}}
				>
					{locales.map((locale) => (
						<DropdownMenuPrimitive.RadioItem
							key={locale.value}
							value={locale.value}
							lang={locale.value}
							className="relative flex cursor-default select-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm outline-none transition-colors focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 motion-reduce:transition-none [&_svg]:shrink-0"
						>
							{locale.icon}
							<span className="flex-1">{locale.label}</span>
							<span className="text-muted-foreground text-xs uppercase">
								{locale.value}
							</span>
							<span className="flex size-3.5 items-center justify-center">
								<DropdownMenuPrimitive.ItemIndicator>
									<Check aria-hidden className="size-3.5" />
								</DropdownMenuPrimitive.ItemIndicator>
							</span>
						</DropdownMenuPrimitive.RadioItem>
					))}
				</DropdownMenuPrimitive.RadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
