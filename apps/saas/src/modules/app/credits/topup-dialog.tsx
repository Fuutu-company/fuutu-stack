"use client";

import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import {
	Badge,
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@fuutu/ui";
import { Zap } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { paymentsErrorKey } from "@/lib/api-error";
import { useImpersonating } from "@/lib/use-impersonating";
import { ImpersonationNotice } from "@/modules/app/components/impersonation-notice";
import { orpc } from "@/utils/orpc";
import type { TopupPackage } from "./use-topup-packages";
import { topupCancelUrl, topupSuccessUrl } from "./use-topup-return";

const log = createLogger({ scope: "topup-dialog" });

interface TopUpDialogProps {
	meterKey: string;
	meterLabel: string;
	/** All purchasable packages — `null` while loading. */
	packages: TopupPackage[] | null;
	/** Set for an org balance; the checkout then credits the org. */
	organizationId?: string;
	/** False for org members without `payment:create` — they get a hint. */
	canPurchase?: boolean;
}

/**
 * "Buy more credits" for one meter card: a dialog with only the top-up
 * packages of that meter; picking one opens the provider checkout, which
 * returns to this page with `?topup=success` (`useTopupReturn`).
 */
export function TopUpDialog({
	meterKey,
	meterLabel,
	packages,
	organizationId,
	canPurchase = true,
}: TopUpDialogProps) {
	const t = useTranslations("credits");
	const tp = useTranslations("payments");
	const tCommon = useTranslations("common");
	const locale = useLocale();
	const impersonating = useImpersonating();
	const [open, setOpen] = useState(false);
	const [redirecting, setRedirecting] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	if (packages === null) return null;
	const meterPackages = packages.filter((p) => p.meterKey === meterKey);

	if (meterPackages.length === 0) {
		// Nothing to sell for this meter: no button in production, a setup
		// hint while developing.
		if (env.NODE_ENV === "production") return null;
		return (
			<p
				className="rounded-xl bg-muted/60 p-3 text-muted-foreground text-xs"
				data-testid="topup-not-configured"
			>
				{t("topup.devNotConfigured", { meter: meterKey })}
			</p>
		);
	}

	if (!canPurchase) {
		return (
			<p
				className="rounded-xl bg-muted/60 p-3 text-muted-foreground text-sm"
				data-testid="topup-no-permission"
			>
				{t("topup.askAdmin")}
			</p>
		);
	}

	const buy = async (topupId: string) => {
		setRedirecting(topupId);
		setError(null);
		try {
			const result = await orpc.payments.topupCheckout.create.call({
				topupId,
				organizationId,
				successUrl: topupSuccessUrl(),
				cancelUrl: topupCancelUrl(),
			});
			window.location.href = result.url;
		} catch (err) {
			log.warn("topup checkout failed", { err });
			const key = paymentsErrorKey(err);
			setError(key ? tp(key) : t("topup.unavailable"));
			setRedirecting(null);
		}
	};

	const changeOpen = (next: boolean) => {
		setOpen(next);
		if (!next) setError(null);
	};

	return (
		<Dialog open={open} onOpenChange={changeOpen}>
			<DialogTrigger asChild>
				<Button className="w-full">{t("buyMore")}</Button>
			</DialogTrigger>
			<DialogContent closeLabel={tCommon("close")}>
				<DialogHeader>
					<DialogTitle>
						{t("topup.dialogTitle", { meter: meterLabel })}
					</DialogTitle>
					<DialogDescription>{t("topup.description")}</DialogDescription>
				</DialogHeader>

				{impersonating && <ImpersonationNotice />}

				{error && (
					<div
						role="alert"
						className="rounded-md bg-destructive/10 p-3 text-destructive text-sm"
					>
						{error}
					</div>
				)}

				<ul className="space-y-3" data-testid="topup-packages">
					{meterPackages.map((topup) => (
						<li
							key={topup.id}
							className="flex items-center gap-3 rounded-xl border p-4"
						>
							<Zap className="size-5 shrink-0 text-muted-foreground" />
							<div className="min-w-0 flex-1">
								<div className="flex flex-wrap items-center gap-2 font-medium">
									{t.has(`topup.packages.${topup.id}.label`)
										? t(`topup.packages.${topup.id}.label`)
										: `${topup.amount.toLocaleString(locale)} ${meterLabel}`}
									{topup.popular && (
										<Badge variant="default">{t("topup.popular")}</Badge>
									)}
								</div>
								<p className="text-muted-foreground text-xs">
									{t.has(`topup.packages.${topup.id}.description`)
										? t(`topup.packages.${topup.id}.description`)
										: t("topup.perPackage")}
								</p>
							</div>
							<div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center sm:gap-3">
								<span className="font-extrabold font-heading text-lg tabular-nums tracking-heading">
									{topup.displayPrice}
								</span>
								<Button
									size="sm"
									disabled={redirecting !== null || impersonating}
									onClick={() => buy(topup.id)}
								>
									{redirecting === topup.id
										? t("topup.redirecting")
										: t("topup.buy")}
								</Button>
							</div>
						</li>
					))}
				</ul>
			</DialogContent>
		</Dialog>
	);
}
