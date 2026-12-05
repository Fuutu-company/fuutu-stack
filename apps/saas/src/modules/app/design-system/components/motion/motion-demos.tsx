"use client";

import {
	Button,
	Card,
	Label,
	PageTransition,
	Skeleton,
	SkeletonExit,
	SuccessCheck,
	Switch,
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
	useButtonStatus,
} from "@fuutu/ui";
import {
	MOTION_DURATION_TOKENS,
	MOTION_EASINGS,
	parseDurationMs,
} from "@fuutu/ui/motion";
import { cn } from "@fuutu/utils/cn";
import { Mail } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { startTransition, useEffect, useId, useState } from "react";

/** A fake request, long enough to see the pending state. */
const FAKE_LATENCY_MS = 900;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Duration tokens as the browser resolves them right now (0 under reduced motion). */
export function MotionDurations() {
	const t = useTranslations("designSystem.motion.tokens");
	const format = useFormatter();
	const [values, setValues] = useState<Record<string, number>>({});
	useEffect(() => {
		const style = getComputedStyle(document.documentElement);
		setValues(
			Object.fromEntries(
				MOTION_DURATION_TOKENS.map((token) => [
					token,
					parseDurationMs(style.getPropertyValue(token)),
				]),
			),
		);
	}, []);
	return (
		<ul className="space-y-2" data-testid="motion-durations">
			{MOTION_DURATION_TOKENS.map((token) => {
				const ms = values[token];
				return (
					<li key={token} className="flex items-baseline gap-3 text-sm">
						<code className="w-44 shrink-0 font-mono text-xs">{token}</code>
						<span className="w-14 shrink-0 font-semibold tabular-nums">
							{ms === undefined
								? ""
								: format.number(ms, {
										style: "unit",
										unit: "millisecond",
										unitDisplay: "narrow",
									})}
						</span>
						<span className="min-w-0 text-muted-foreground text-xs">
							{t(`notes.${token.replace("--duration-", "")}`)}
						</span>
					</li>
				);
			})}
		</ul>
	);
}

/** Each curve moving a dot, slowed to one second so its shape is visible. */
export function MotionCurves() {
	const t = useTranslations("designSystem.motion.tokens");
	const [played, setPlayed] = useState(false);
	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between gap-3">
				<p className="text-muted-foreground text-xs">{t("slowed")}</p>
				<Button
					size="sm"
					variant="outline"
					onClick={() => setPlayed((p) => !p)}
				>
					{t("play")}
				</Button>
			</div>
			<ul className="space-y-3">
				{MOTION_EASINGS.map((utility) => (
					<li key={utility} className="space-y-1">
						<code className="font-mono text-xs">{utility}</code>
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
	);
}

/** Button status: pending (spinner) → success (check) → idle, same width. */
export function ButtonStatusDemo() {
	const t = useTranslations("designSystem.motion.demos");
	const [pending, setPending] = useState(false);
	const status = useButtonStatus(pending, true);
	return (
		<div className="flex flex-wrap items-center gap-3">
			<Button
				status={status}
				pendingLabel={t("sending")}
				onClick={async () => {
					setPending(true);
					await wait(FAKE_LATENCY_MS);
					setPending(false);
				}}
			>
				<Mail />
				{t("invite")}
			</Button>
			<Button variant="outline" status="pending" pendingLabel={t("sending")}>
				{t("invite")}
			</Button>
			<Button variant="secondary" status="success">
				{t("invite")}
			</Button>
		</div>
	);
}

export function SuccessCheckDemo() {
	const t = useTranslations("designSystem.motion.demos");
	const [round, setRound] = useState(0);
	return (
		<div className="flex items-center gap-4">
			<SuccessCheck key={round} className="size-6 text-success" />
			<Button
				size="sm"
				variant="outline"
				onClick={() => setRound((r) => r + 1)}
			>
				{t("replay")}
			</Button>
		</div>
	);
}

export function TabsSwitchDemo() {
	const t = useTranslations("designSystem.motion.demos");
	const id = useId();
	const tabs = ["overview", "activity", "settings"] as const;
	return (
		<div className="space-y-6">
			<Tabs defaultValue="overview">
				<TabsList>
					{tabs.map((tab) => (
						<TabsTrigger key={tab} value={tab}>
							{t(`tabs.${tab}`)}
						</TabsTrigger>
					))}
				</TabsList>
				{tabs.map((tab) => (
					<TabsContent
						key={tab}
						value={tab}
						className="text-muted-foreground text-sm"
					>
						{t("tabs.panel", { tab: t(`tabs.${tab}`) })}
					</TabsContent>
				))}
			</Tabs>
			<div className="flex items-center gap-3">
				<Switch id={id} defaultChecked />
				<Label htmlFor={id}>{t("switch")}</Label>
			</div>
		</div>
	);
}

/**
 * Skeleton → content, and an opt-in page transition: inside a React
 * transition the skeleton leaves (`SkeletonExit`) and the next "page"
 * rises in (`PageTransition`), as a route does.
 */
export function RevealDemo() {
	const t = useTranslations("designSystem.motion.demos");
	const [page, setPage] = useState(1);
	const [loading, setLoading] = useState(false);
	const next = async () => {
		startTransition(() => setLoading(true));
		await wait(FAKE_LATENCY_MS);
		startTransition(() => {
			setPage((p) => p + 1);
			setLoading(false);
		});
	};
	return (
		<div className="space-y-3">
			<div className="h-24 max-w-sm">
				{loading ? (
					<SkeletonExit>
						<div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/5">
							<Skeleton className="h-4 w-28" />
							<Skeleton className="h-3 w-full" />
							<Skeleton className="h-3 w-1/2" />
						</div>
					</SkeletonExit>
				) : (
					<PageTransition key={page}>
						<Card className="motion-reveal gap-1 p-4">
							<p className="font-bold text-sm">{t("pageTitle", { page })}</p>
							<p className="text-muted-foreground text-xs">{t("pageBody")}</p>
						</Card>
					</PageTransition>
				)}
			</div>
			<Button size="sm" variant="outline" onClick={next} disabled={loading}>
				{t("next")}
			</Button>
		</div>
	);
}
