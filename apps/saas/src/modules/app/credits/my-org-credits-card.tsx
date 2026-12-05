"use client";

import { createLogger } from "@fuutu/logs";
import { Badge, Card, CardContent, Progress, Skeleton } from "@fuutu/ui";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { orpc } from "@/utils/orpc";
import { formatCreditAmount } from "./credit-amount";
import { CreditEventLabel } from "./credit-event-label";

const log = createLogger({ scope: "my-org-credits" });

/** Own recent events shown on the card. */
const RECENT = 5;

type MemberUsage = Awaited<ReturnType<typeof orpc.credits.members.call>>;

/**
 * "My credits in this org" on My membership: what the viewer used of each
 * org meter this period (their share or cap when one applies), what is left
 * in the org's pool (`paymentsConfig.memberSeesPoolRemaining`) and their own
 * recent events. No other member's usage, no buying — that is the org's
 * credits section for those who manage it.
 */
export function MyOrgCreditsCard({
	organizationId,
	userId,
}: {
	organizationId: string;
	userId: string;
}) {
	const t = useTranslations("credits");
	const tm = useTranslations("organizations.settings.membership");
	const locale = useLocale();

	const balance = useQuery(
		orpc.credits.balance.queryOptions({ input: { organizationId } }),
	);
	const history = useQuery(
		orpc.credits.history.queryOptions({
			input: { organizationId, limit: RECENT },
		}),
	);
	const meterKeys = (balance.data?.balances ?? [])
		.filter((b) => !b.unlimited)
		.map((b) => b.meterKey);
	const usage = useQuery({
		queryKey: ["my-org-credits", organizationId, meterKeys.join(",")],
		enabled: meterKeys.length > 0,
		queryFn: async () => {
			const results = await Promise.all(
				meterKeys.map((meterKey) =>
					orpc.credits.members
						.call({ organizationId, meterKey })
						// Member usage switched off (NOT_FOUND) → only the pool.
						.catch((err: unknown) => {
							log.warn("own usage fetch failed", { err, meterKey });
							return null;
						}),
				),
			);
			return results.filter((r): r is MemberUsage => r !== null);
		},
	});

	const meterLabel = (key: string, fallback: string) =>
		t.has(`meters.${key}`) ? t(`meters.${key}`) : fallback;

	if (balance.isPending || history.isPending) {
		return <Skeleton className="h-48 rounded-2xl" />;
	}

	const balances = balance.data?.balances ?? [];
	const events = history.data?.events ?? [];
	const own = (meterKey: string) =>
		usage.data
			?.find((u) => u.meterKey === meterKey)
			?.members.find((m) => m.userId === userId);

	return (
		<Card className="py-0" data-testid="membership-credits">
			<CardContent className="space-y-6 p-6 md:p-8">
				<div className="space-y-1">
					<h2 className="font-bold font-heading text-lg tracking-heading">
						{tm("creditsTitle")}
					</h2>
					<p className="text-muted-foreground text-sm">
						{tm("creditsDescription")}
					</p>
				</div>

				{balances.map((b) => {
					const mine = own(b.meterKey);
					const limit = mine ? (mine.cap ?? mine.included) : null;
					return (
						<div key={b.meterKey} className="space-y-2">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<p className="font-medium">{meterLabel(b.meterKey, b.label)}</p>
								<Badge variant="secondary">
									{b.unlimited
										? t("unlimited")
										: tm("poolLeft", {
												amount: formatCreditAmount(t, locale, b.unit, b.total),
											})}
								</Badge>
							</div>
							{mine && (
								<>
									<p className="text-sm">
										{limit === null
											? tm("youUsed", { used: mine.consumed })
											: tm("youUsedOf", { used: mine.consumed, total: limit })}
									</p>
									{limit !== null && limit > 0 && (
										<Progress
											value={Math.min(100, (mine.consumed / limit) * 100)}
											className="h-2"
											indicatorClassName="bg-area-ai-foreground"
										/>
									)}
								</>
							)}
						</div>
					);
				})}

				<div className="space-y-2">
					<h3 className="font-medium text-sm">{tm("creditsRecent")}</h3>
					{events.length === 0 ? (
						<p className="text-muted-foreground text-sm">{t("noHistory")}</p>
					) : (
						events.map((event) => (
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
						))
					)}
				</div>
			</CardContent>
		</Card>
	);
}
