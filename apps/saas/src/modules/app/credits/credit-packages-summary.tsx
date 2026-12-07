"use client";

import { useLocale, useTranslations } from "next-intl";
import type { orpc } from "@/utils/orpc";
import { formatCreditAmount } from "./credit-amount";

type Balance = Awaited<
	ReturnType<typeof orpc.credits.balance.call>
>["balances"][number];

/** `balance.topups` holds every package; `balance.manual` is the support-granted part. */
export function CreditPackagesSummary({ balance }: { balance: Balance }) {
	const t = useTranslations("credits");
	const locale = useLocale();
	const amount = (count: number) =>
		formatCreditAmount(t, locale, balance.unit, count);
	const purchased = {
		packageCount: balance.topups.packageCount - balance.manual.packageCount,
		remaining: balance.topups.remaining - balance.manual.remaining,
	};
	return (
		<>
			{purchased.packageCount > 0 && (
				<div className="space-y-2" data-testid="credit-topups">
					<div className="flex items-center justify-between text-sm">
						<span className="text-muted-foreground">{t("topups")}</span>
						<span className="font-medium">
							{t("packages", { count: purchased.packageCount })}
						</span>
					</div>
					<div className="flex items-center justify-between text-sm">
						<span className="text-muted-foreground">{t("remainingLabel")}</span>
						<span className="font-medium">{amount(purchased.remaining)}</span>
					</div>
				</div>
			)}
			{balance.manual.packageCount > 0 && (
				<div
					className="flex items-center justify-between text-sm"
					data-testid="credit-support"
				>
					<span className="text-muted-foreground">{t("fromSupport")}</span>
					<span className="font-medium">
						{amount(balance.manual.remaining)}
					</span>
				</div>
			)}
		</>
	);
}
