"use client";

import { createLogger } from "@fuutu/logs";
import {
	AreaIcon,
	Badge,
	Card,
	CardContent,
	PageHeader,
	Progress,
} from "@fuutu/ui";
import { Coins } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { CreditsSkeleton } from "@/modules/app/components/route-skeletons";

import { orpc } from "@/utils/orpc";
import { formatCreditAmount } from "./credit-amount";
import { CreditEventLabel } from "./credit-event-label";
import { TopUpDialog } from "./topup-dialog";
import { useTopupPackages } from "./use-topup-packages";
import { useTopupReturn } from "./use-topup-return";

const log = createLogger({ scope: "credit-balance-view" });

type BalanceResult = Awaited<ReturnType<typeof orpc.credits.balance.call>>;
type HistoryResult = Awaited<ReturnType<typeof orpc.credits.history.call>>;

/** `showHeader={false}` when a parent page (the settings tabs) owns the title. */
export function CreditBalanceView({
	showHeader = true,
}: {
	showHeader?: boolean;
}) {
	const t = useTranslations("credits");
	const locale = useLocale();
	const [balances, setBalances] = useState<BalanceResult["balances"]>([]);
	const [history, setHistory] = useState<HistoryResult["events"]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	// `silent`: refresh in place (after a top-up) without the skeleton.
	const load = useCallback(
		async (silent = false) => {
			if (!silent) setLoading(true);
			setError(null);
			try {
				const [balanceRes, historyRes] = await Promise.all([
					orpc.credits.balance.call({}),
					orpc.credits.history.call({}),
				]);
				setBalances(balanceRes.balances ?? []);
				setHistory(historyRes.events ?? []);
			} catch (err) {
				log.warn("credits fetch failed", { err });
				setError(t("loadError"));
			} finally {
				setLoading(false);
			}
		},
		[t],
	);

	useEffect(() => {
		void load();
	}, [load]);

	const topupPackages = useTopupPackages();
	useTopupReturn(() => void load(true));

	const meterLabel = (balance: BalanceResult["balances"][number]) =>
		t.has(`meters.${balance.meterKey}`)
			? t(`meters.${balance.meterKey}`)
			: balance.label;

	const header = showHeader && (
		<PageHeader variant="compact" title={t("title")} />
	);

	if (loading || error) {
		return (
			<div className="space-y-6">
				{header}
				{error ? (
					<div className="rounded-xl bg-destructive/10 p-4 text-destructive text-sm">
						{error}
					</div>
				) : (
					<CreditsSkeleton />
				)}
			</div>
		);
	}

	return (
		<div className="motion-reveal space-y-6">
			{header}

			{balances.length === 0 ? (
				<Card className="py-0">
					<CardContent className="p-6 md:p-8">
						<p className="text-muted-foreground text-sm">{t("noBalances")}</p>
					</CardContent>
				</Card>
			) : (
				<div className="grid gap-6 md:grid-cols-2">
					{balances.map((balance) => (
						<Card key={balance.meterKey} className="py-0">
							<CardContent className="space-y-4 p-6 md:p-8">
								<div className="flex items-center justify-between">
									<div className="flex items-center gap-3">
										<AreaIcon area="ai">
											<Coins />
										</AreaIcon>
										<div>
											<p className="font-medium">{meterLabel(balance)}</p>
											<p className="text-muted-foreground text-xs">
												{balance.unlimited
													? t("unlimited")
													: `${t("total")}: ${t("remaining", { count: balance.total })}`}
											</p>
										</div>
									</div>
									<Badge variant="secondary">
										{balance.unlimited
											? t("unlimited")
											: formatCreditAmount(
													t,
													locale,
													balance.unit,
													balance.total,
												)}
									</Badge>
								</div>

								{!balance.unlimited && (
									<div className="space-y-2">
										<div className="flex items-center justify-between text-sm">
											<span className="text-muted-foreground">
												{t("recurring")}
											</span>
											<span className="font-medium">
												{t("of", {
													used: balance.recurring.consumed,
													total: balance.recurring.granted,
												})}
											</span>
										</div>
										<Progress
											value={
												balance.recurring.granted > 0
													? (balance.recurring.consumed /
															balance.recurring.granted) *
														100
													: 0
											}
											className="h-2"
											indicatorClassName="bg-area-ai-foreground"
										/>
									</div>
								)}

								{balance.topups.packageCount > 0 && (
									<div className="space-y-2">
										<div className="flex items-center justify-between text-sm">
											<span className="text-muted-foreground">
												{t("topups")}
											</span>
											<span className="font-medium">
												{t("packages", { count: balance.topups.packageCount })}
											</span>
										</div>
										<div className="flex items-center justify-between text-sm">
											<span className="text-muted-foreground">
												{t("remainingLabel")}
											</span>
											<span className="font-medium">
												{formatCreditAmount(
													t,
													locale,
													balance.unit,
													balance.topups.remaining,
												)}
											</span>
										</div>
									</div>
								)}

								<TopUpDialog
									meterKey={balance.meterKey}
									meterLabel={meterLabel(balance)}
									packages={topupPackages}
								/>
							</CardContent>
						</Card>
					))}
				</div>
			)}

			<Card className="py-0">
				<CardContent className="space-y-4 p-6 md:p-8">
					<h2 className="font-bold font-heading text-lg tracking-heading">
						{t("history")}
					</h2>
					{history.length === 0 ? (
						<p className="text-muted-foreground text-sm">{t("noHistory")}</p>
					) : (
						<div className="space-y-2">
							{history.map((event) => (
								<div
									key={event.id}
									className="flex items-center justify-between rounded-xl bg-muted/60 p-3"
								>
									<div className="min-w-0">
										<CreditEventLabel event={event} />
										<p className="text-muted-foreground text-xs" data-volatile>
											{new Date(event.createdAt).toLocaleString(locale)}
										</p>
									</div>
									<Badge variant={event.amount > 0 ? "default" : "destructive"}>
										{event.amount > 0 ? "+" : ""}
										{event.amount}
									</Badge>
								</div>
							))}
						</div>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
