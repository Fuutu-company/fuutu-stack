"use client";

import { Card } from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useRef } from "react";

/**
 * One interaction twice: the left column runs with every motion token at
 * zero (`data-motion="off"`), the right one with the motion system.
 * `render` gets the column element so JS-timed parts (presence, counters)
 * read the column's tokens.
 */
export function Compare({
	title,
	description,
	render,
	before,
}: {
	title: string;
	description: ReactNode;
	render: (
		scope: RefObject<HTMLDivElement | null>,
		motion: boolean,
	) => ReactNode;
	/** The old behaviour, when it differs from "same thing, no motion". */
	before?: ReactNode;
}) {
	const t = useTranslations("designSystem.motion");
	const offRef = useRef<HTMLDivElement>(null);
	const onRef = useRef<HTMLDivElement>(null);
	return (
		<Card className="gap-4 p-6" data-testid="motion-compare">
			<div className="space-y-1">
				<h3 className="font-bold font-heading text-base tracking-heading">
					{title}
				</h3>
				<p className="text-muted-foreground text-sm leading-6">{description}</p>
			</div>
			<div className="grid gap-4 sm:grid-cols-2">
				<div
					ref={offRef}
					data-motion="off"
					className="min-w-0 space-y-3 rounded-xl bg-muted/50 p-4"
				>
					<p className="font-semibold text-muted-foreground text-xs">
						{t("before")}
					</p>
					{before ?? render(offRef, false)}
				</div>
				<div
					ref={onRef}
					className="min-w-0 space-y-3 rounded-xl bg-muted/50 p-4"
				>
					<p className="font-semibold text-primary text-xs">{t("after")}</p>
					{render(onRef, true)}
				</div>
			</div>
		</Card>
	);
}
