"use client";

import {
	AnimatedNumber,
	Button,
	type ButtonStatus,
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
	usePresence,
} from "@fuutu/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import {
	type RefObject,
	startTransition,
	useEffect,
	useId,
	useState,
} from "react";
import { toast } from "sonner";
import { type OptimisticContext, optimisticUpdate } from "@/lib/optimistic";

const FAKE_LATENCY_MS = 900;
const SUCCESS_MS = 1200;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** New behaviour: spinner, then check, same width, focus kept. */
export function ButtonDemo() {
	const t = useTranslations("designSystem.motion.demos.button");
	const [status, setStatus] = useState<ButtonStatus>("idle");
	useEffect(() => {
		if (status !== "success") return;
		const timer = setTimeout(() => setStatus("idle"), SUCCESS_MS);
		return () => clearTimeout(timer);
	}, [status]);
	return (
		<Button
			status={status}
			onClick={async () => {
				setStatus("pending");
				await wait(FAKE_LATENCY_MS);
				setStatus("success");
			}}
		>
			<Mail />
			{t("action")}
		</Button>
	);
}

/** The kit's old pattern: disabled while busy, label swapped (width jumps). */
export function ButtonDemoBefore() {
	const t = useTranslations("designSystem.motion.demos.button");
	const [busy, setBusy] = useState(false);
	return (
		<Button
			disabled={busy}
			onClick={async () => {
				setBusy(true);
				await wait(FAKE_LATENCY_MS);
				setBusy(false);
			}}
		>
			<Mail />
			{busy ? t("pendingOld") : t("action")}
		</Button>
	);
}

type DemoInvite = { email: string; optimistic?: boolean };
type DemoVars = { email: string; fail: boolean };
const SAMPLE = ["ada", "grace", "linus", "margaret", "alan", "barbara"];

/**
 * The real optimistic helper against a demo cache entry: the row is in the
 * cache before the (fake) request starts; a failure restores the snapshot.
 */
export function ListDemo({
	scope,
	optimistic,
}: {
	scope: RefObject<HTMLDivElement | null>;
	optimistic: boolean;
}) {
	const t = useTranslations("designSystem.motion.demos.list");
	const id = useId();
	const queryKey = ["design", "motion", "list", id] as const;
	const queryClient = useQueryClient();
	const { data = [] } = useQuery({
		queryKey,
		queryFn: () => queryClient.getQueryData<DemoInvite[]>(queryKey) ?? [],
		initialData: [{ email: "ada@example.com" }],
		staleTime: Number.POSITIVE_INFINITY,
	});
	const [count, setCount] = useState(1);
	const handlers = optimisticUpdate<
		DemoInvite[],
		{ email: string; fail: boolean }
	>(queryClient, {
		queryKey,
		update: (list, { email }) => [...list, { email, optimistic: true }],
		onRollback: (_e, { email }) => toast.error(t("failed", { email })),
	});
	const mutation = useMutation<
		string,
		Error,
		DemoVars,
		OptimisticContext | undefined
	>({
		mutationFn: async ({ email, fail }) => {
			await wait(FAKE_LATENCY_MS);
			if (fail) throw new Error("demo");
			return email;
		},
		onMutate: optimistic ? handlers.onMutate : undefined,
		onError: (e, vars, context) => {
			if (optimistic) handlers.onError(e, vars, context);
			else toast.error(t("failed", { email: vars.email }));
		},
		// Confirmed: the optimistic row becomes a real one (no re-enter, same
		// key); without optimism the row only appears now.
		onSuccess: (email) =>
			queryClient.setQueryData<DemoInvite[]>(queryKey, (list = []) =>
				optimistic
					? list.map((i) => (i.email === email ? { email } : i))
					: [...list, { email }],
			),
	});
	const rows = usePresence(data, (i) => i.email, scope);

	const add = (fail: boolean) => {
		const name = SAMPLE[count % SAMPLE.length] ?? "user";
		setCount((c) => c + 1);
		mutation.mutate({ email: `${name}${count}@example.com`, fail });
	};
	const remove = (email: string) =>
		queryClient.setQueryData<DemoInvite[]>(queryKey, (list = []) =>
			list.filter((i) => i.email !== email),
		);

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap gap-2">
				<Button size="sm" onClick={() => add(false)}>
					{t("invite")}
				</Button>
				<Button size="sm" variant="outline" onClick={() => add(true)}>
					{t("inviteFail")}
				</Button>
			</div>
			{rows.length === 0 ? (
				<p className="text-muted-foreground text-sm">{t("empty")}</p>
			) : (
				<ul className="divide-y overflow-hidden rounded-xl border bg-card">
					{rows.map(({ key, item, state }) => (
						<li key={key} data-presence={state} className="motion-row">
							<div className="flex min-h-0 items-center justify-between gap-2 overflow-hidden px-3 py-2">
								<div className="min-w-0">
									<p className="truncate font-medium text-sm">{item.email}</p>
									<p className="text-muted-foreground text-xs">
										{item.optimistic ? t("pending") : t("confirmed")}
									</p>
								</div>
								<Button
									size="icon-sm"
									variant="ghost"
									disabled={item.optimistic || state === "exiting"}
									onClick={() => remove(item.email)}
								>
									<X />
									<span className="sr-only">
										{t("remove", { email: item.email })}
									</span>
								</Button>
							</div>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

export function CounterDemo({ animated }: { animated: boolean }) {
	const t = useTranslations("designSystem.motion.demos.counter");
	const format = useFormatter();
	const [value, setValue] = useState(128);
	return (
		<div className="space-y-3">
			<div>
				<p className="text-muted-foreground text-xs">{t("label")}</p>
				<p className="font-bold font-heading text-3xl tabular-nums">
					{animated ? (
						<AnimatedNumber value={value} format={(n) => format.number(n)} />
					) : (
						format.number(value)
					)}
				</p>
			</div>
			<Button
				size="sm"
				variant="outline"
				onClick={() =>
					setValue((v) =>
						Math.max(0, v + Math.round((Math.random() - 0.3) * 900)),
					)
				}
			>
				{t("randomize")}
			</Button>
		</div>
	);
}

export function TabsDemo() {
	const t = useTranslations("designSystem.motion.demos.tabs");
	const tabs = ["overview", "activity", "settingsTab"] as const;
	return (
		<Tabs defaultValue="overview">
			<TabsList>
				{tabs.map((tab) => (
					<TabsTrigger key={tab} value={tab}>
						{t(tab)}
					</TabsTrigger>
				))}
			</TabsList>
			{tabs.map((tab) => (
				<TabsContent
					key={tab}
					value={tab}
					className="text-muted-foreground text-sm"
				>
					{t("panel", { tab: t(tab) })}
				</TabsContent>
			))}
		</Tabs>
	);
}

export function SwitchDemo() {
	const t = useTranslations("designSystem.motion.demos.switch");
	const id = useId();
	return (
		<div className="flex items-center gap-3">
			<Switch id={id} defaultChecked />
			<Label htmlFor={id}>{t("label")}</Label>
		</div>
	);
}

export function RevealDemo({ animated }: { animated: boolean }) {
	const t = useTranslations("designSystem.motion.demos.reveal");
	const [loading, setLoading] = useState(false);
	const [round, setRound] = useState(0);
	return (
		<div className="space-y-3">
			<div className="h-20 rounded-xl border bg-card p-3">
				{loading ? (
					<div className="space-y-2">
						<Skeleton className="h-4 w-36" />
						<Skeleton className="h-3 w-full" />
						<Skeleton className="h-3 w-2/3" />
					</div>
				) : (
					<div key={round} className={animated ? "motion-reveal" : undefined}>
						<p className="font-bold text-sm">{t("heading")}</p>
						<p className="text-muted-foreground text-xs leading-5">
							{t("body")}
						</p>
					</div>
				)}
			</div>
			<Button
				size="sm"
				variant="outline"
				disabled={loading}
				onClick={async () => {
					setLoading(true);
					await wait(FAKE_LATENCY_MS);
					setRound((r) => r + 1);
					setLoading(false);
				}}
			>
				{t("reload")}
			</Button>
		</div>
	);
}

export function SuccessCheckDemo() {
	const t = useTranslations("designSystem.motion.demos.check");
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

/**
 * A route change in miniature: inside a transition, the skeleton leaves
 * (`SkeletonExit`) and the new "page" rises in (`PageTransition`) — the
 * same components the members route uses in its loading.tsx and page.tsx.
 */
export function RouteDemo() {
	const t = useTranslations("designSystem.motion.demos.route");
	const [page, setPage] = useState(1);
	const [loading, setLoading] = useState(false);
	const go = async () => {
		startTransition(() => setLoading(true));
		await wait(FAKE_LATENCY_MS / 2);
		startTransition(() => {
			setPage((p) => p + 1);
			setLoading(false);
		});
	};
	return (
		<div className="space-y-3">
			<div className="h-24">
				{loading ? (
					<SkeletonExit>
						<div className="space-y-2 rounded-xl border bg-card p-3">
							<Skeleton className="h-4 w-28" />
							<Skeleton className="h-3 w-full" />
							<Skeleton className="h-3 w-1/2" />
						</div>
					</SkeletonExit>
				) : (
					<PageTransition key={page}>
						<Card className="gap-1 p-3">
							<p className="font-bold text-sm">{t("pageTitle", { page })}</p>
							<p className="text-muted-foreground text-xs">{t("pageBody")}</p>
						</Card>
					</PageTransition>
				)}
			</div>
			<Button size="sm" variant="outline" onClick={go} disabled={loading}>
				{t("next")}
			</Button>
		</div>
	);
}
