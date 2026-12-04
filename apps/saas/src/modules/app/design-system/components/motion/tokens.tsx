"use client";

import { Button, Card } from "@fuutu/ui";
import { parseDurationMs } from "@fuutu/ui/motion";
import { cn } from "@fuutu/utils/cn";
import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";

const DURATIONS = [
	["--duration-instant", "instant"],
	["--duration-fast", "fast"],
	["--duration-base", "base"],
	["--duration-slow", "slow"],
	["--duration-spring", "spring"],
	["--duration-spring-bouncy", "springBouncy"],
	["--duration-count", "count"],
] as const;

const CURVES = [
	["ease-standard", "standard"],
	["ease-enter", "enter"],
	["ease-exit", "exit"],
	["ease-spring", "spring"],
	["ease-spring-bouncy", "springBouncy"],
] as const;

/** Duration values are read from the running CSS, not repeated here. */
function useTokenValues() {
	const [values, setValues] = useState<Record<string, number>>({});
	useEffect(() => {
		const read = () => {
			const style = getComputedStyle(document.documentElement);
			setValues(
				Object.fromEntries(
					DURATIONS.map(([token]) => [
						token,
						parseDurationMs(style.getPropertyValue(token)),
					]),
				),
			);
		};
		read();
		const observer = new MutationObserver(read);
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-motion"],
		});
		return () => observer.disconnect();
	}, []);
	return values;
}

export function MotionTokens({ description }: { description: ReactNode }) {
	const t = useTranslations("designSystem.motion.tokens");
	const values = useTokenValues();
	const format = useFormatter();
	const [played, setPlayed] = useState(false);
	return (
		<Card className="gap-6 p-6" data-testid="motion-tokens">
			<div className="space-y-1">
				<h2 className="font-bold font-heading text-lg tracking-heading">
					{t("title")}
				</h2>
				<p className="text-muted-foreground text-sm leading-6">{description}</p>
			</div>
			<div className="grid gap-8 lg:grid-cols-2">
				<div className="space-y-3">
					<h3 className="font-bold text-sm">{t("durations")}</h3>
					<ul className="space-y-2">
						{DURATIONS.map(([token, key]) => (
							<li key={token} className="flex items-baseline gap-3 text-sm">
								<code className="w-44 shrink-0 font-mono text-xs">{token}</code>
								<span className="w-14 shrink-0 font-semibold tabular-nums">
									{values[token] === undefined
										? ""
										: format.number(values[token], {
												style: "unit",
												unit: "millisecond",
												unitDisplay: "narrow",
											})}
								</span>
								<span className="min-w-0 text-muted-foreground text-xs">
									{t(`notes.${key}`)}
								</span>
							</li>
						))}
					</ul>
				</div>
				<div className="space-y-3">
					<div className="flex items-center justify-between gap-3">
						<h3 className="font-bold text-sm">{t("easings")}</h3>
						<Button
							size="sm"
							variant="outline"
							onClick={() => setPlayed((p) => !p)}
						>
							{t("play")}
						</Button>
					</div>
					<p className="text-muted-foreground text-xs">{t("slowed")}</p>
					<ul className="space-y-3">
						{CURVES.map(([utility, key]) => (
							<li key={utility} className="space-y-1">
								<span className="text-muted-foreground text-xs">
									<code className="font-mono text-foreground">{utility}</code>{" "}
									{t(`curves.${key}`)}
								</span>
								<div className="relative h-3 rounded-full bg-muted">
									<span
										aria-hidden="true"
										className={cn(
											"absolute top-0 left-0 size-3 rounded-full bg-primary transition-[left] duration-1000 motion-reduce:transition-none",
											utility,
											played && "left-[calc(100%-0.75rem)]",
										)}
									/>
								</div>
							</li>
						))}
					</ul>
				</div>
			</div>
		</Card>
	);
}
