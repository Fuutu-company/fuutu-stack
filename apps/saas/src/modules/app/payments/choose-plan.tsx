"use client";

import { createLogger } from "@fuutu/logs";
import {
	BILLING_CURRENCY,
	type BillingInterval,
	PLANS,
	type Plan,
	type PlanId,
} from "@fuutu/payments/config";
import {
	buildPricingTiers,
	getSeatPlan,
	type PlanTranslations,
} from "@fuutu/payments/plans";
import { PricingCompact, SeatSelector } from "@fuutu/ui";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { paymentsErrorKey } from "@/lib/api-error";
import { useImpersonating } from "@/lib/use-impersonating";
import { ImpersonationNotice } from "@/modules/app/components/impersonation-notice";
import { orpc } from "@/utils/orpc";

const log = createLogger({ scope: "choose-plan" });

export function ChoosePlan() {
	const t = useTranslations("payments");
	const locale = useLocale();
	const [loading, setLoading] = useState<PlanId | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [seatCount, setSeatCount] = useState(1);
	// Checkout refuses impersonation sessions (denyImpersonation).
	const impersonating = useImpersonating();

	// Personal checkout only: with billing attached to organizations the
	// `/choose-plan` page redirects to the org billing page of the org in
	// the URL (`/organizations/<slug>/settings/billing`), never to the
	// session's active org. The seat-priced plan (first `seatBased` plan a
	// user may buy) prices the selector.
	const seatPlan = getSeatPlan("user")?.plan;
	const showSeatSelector = seatPlan !== undefined;

	async function checkout(planId: PlanId, interval?: BillingInterval) {
		setLoading(planId);
		setError(null);
		try {
			const plan: Plan = PLANS[planId];
			const seats = plan.seatBased ? seatCount : undefined;
			const result = await orpc.payments.checkout.create.call({
				planId,
				interval,
				successUrl: "/dashboard",
				cancelUrl: "/choose-plan",
				seats,
			});
			if (result?.url) {
				window.location.href = result.url;
			}
		} catch (e) {
			log.error("checkout failed", { err: e });
			setError(t(paymentsErrorKey(e) ?? "choosePlan.error"));
		} finally {
			setLoading(null);
		}
	}

	const resolve = (id: PlanId): PlanTranslations => ({
		name: t(`plans.${id}.name`),
		description: t(`plans.${id}.description`),
		priceSuffix: t(`plans.${id}.priceSuffix`),
		yearlyPriceSuffix: t(`plans.${id}.yearlyPriceSuffix`),
		featureLabels: t.raw(`plans.${id}.featureLabels`) as Record<string, string>,
		ctaLabel: t(`plans.${id}.ctaLabel`),
	});

	const tiers = buildPricingTiers({
		audience: "saas",
		t: resolve,
		onCtaClick: checkout,
		loadingId: loading,
		pendingLabel: t("choosePlan.redirecting"),
		allDisabled: loading !== null || impersonating,
		seatCountFor: (id) =>
			(PLANS[id] as Plan).seatBased ? seatCount : undefined,
	});

	const seatCurrency = seatPlan?.currency ?? BILLING_CURRENCY;
	const currencySymbol =
		new Intl.NumberFormat(locale, {
			style: "currency",
			currency: seatCurrency,
		})
			.formatToParts(0)
			.find((part) => part.type === "currency")?.value ?? seatCurrency;

	return (
		<div className="space-y-6">
			{impersonating && <ImpersonationNotice />}

			{error && (
				<div className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">
					{error}
				</div>
			)}

			{showSeatSelector && seatPlan && (
				<SeatSelector
					seatCount={seatCount}
					onChange={setSeatCount}
					pricePerSeat={seatPlan.amount}
					currency={seatPlan.currency}
					currencySymbol={currencySymbol}
					locale={locale}
					interval={seatPlan.interval}
					translations={{
						title: t("seatSelector.title"),
						seat: t("seatSelector.seat"),
						seats: t("seatSelector.seats"),
						perMonth: t("seatSelector.perMonth"),
						perYear: t("seatSelector.perYear"),
						description: t("seatSelector.description"),
						decrease: t("seatSelector.decrease"),
						increase: t("seatSelector.increase"),
						seatCount: t("seatSelector.count"),
					}}
				/>
			)}

			<PricingCompact
				tiers={tiers}
				popularLabel={t("choosePlan.popular")}
				monthlyLabel={t("choosePlan.monthly")}
				yearlyLabel={t("choosePlan.yearly")}
				yearlyBadge={t("choosePlan.yearlyBadge")}
				seatLabel={(n) =>
					`${n} ${n === 1 ? t("seatSelector.seat") : t("seatSelector.seats")}`
				}
			/>
		</div>
	);
}
