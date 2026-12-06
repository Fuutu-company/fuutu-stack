"use client";

import { createLogger } from "@fuutu/logs";
import type { BillingInterval, PlanId } from "@fuutu/payments/config";
import {
	buildPricingTiers,
	getFreePlanId,
	type PlanTranslations,
} from "@fuutu/payments/plans";
import {
	AreaIcon,
	Badge,
	Button,
	Card,
	CardContent,
	PricingCompact,
} from "@fuutu/ui";
import { useQuery } from "@tanstack/react-query";
import { CreditCard, ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { paymentsErrorKey } from "@/lib/api-error";
import { useImpersonating } from "@/lib/use-impersonating";
import { ImpersonationNotice } from "@/modules/app/components/impersonation-notice";
import { BillingSkeleton } from "@/modules/app/components/route-skeletons";
import {
	currentPlanOf,
	type PlanPriceIds,
} from "@/modules/app/payments/current-plan";
import { ManualPlanNotice } from "@/modules/app/payments/manual-plan-notice";
import { orpc } from "@/utils/orpc";

const log = createLogger({ scope: "user-billing" });

type ActiveSubscription = {
	id: string;
	status: string;
	productId: string | null;
	/** Resolved on the server — covers no-trial products too. */
	planId: PlanId | null;
	interval: BillingInterval | null;
	currentPeriodEnd?: Date | null;
};

export function UserSettingsBilling({
	priceIds,
}: {
	priceIds: Partial<Record<PlanId, PlanPriceIds>>;
}) {
	const t = useTranslations();
	const tp = useTranslations("payments");
	const [activeSub, setActiveSub] = useState<ActiveSubscription | null>(null);
	const [subLoading, setSubLoading] = useState(true);
	// The plan the user is on — every plan they hold, a manual one too.
	const planQuery = useQuery(
		orpc.payments.subscription.plan.queryOptions({ input: {} }),
	);
	const loading = subLoading || planQuery.isPending;
	const freePlanId = getFreePlanId();
	const [checkoutLoading, setCheckoutLoading] = useState<PlanId | null>(null);
	const [error, setError] = useState<string | null>(null);
	// Checkout and portal refuse impersonation sessions (denyImpersonation).
	const impersonating = useImpersonating();

	const load = useCallback(async () => {
		setSubLoading(true);
		try {
			const sub = await orpc.payments.subscription.active.call({});
			if (sub) {
				setActiveSub({
					id: sub.id,
					status: sub.status,
					productId: sub.productId ?? null,
					planId: sub.planId,
					interval: sub.interval,
					currentPeriodEnd: sub.currentPeriodEnd ?? null,
				});
			}
		} catch (err) {
			log.warn("subscription fetch failed", { err });
		} finally {
			setSubLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	// The entitlement's plan is current (a plan support assigned by hand
	// too); the provider subscription adds its billing interval.
	const { planId: activePlanId = "free", interval: activeInterval } =
		currentPlanOf({
			entitlementPlanId: planQuery.data?.planId,
			subscription: activeSub,
			priceIds,
			freePlanId,
		});
	// A paid plan without a provider subscription (assigned by support,
	// lifetime) is no "No active subscription · Free".
	const onHeldPlan = !activeSub && activePlanId !== (freePlanId ?? "free");

	async function checkout(planId: PlanId, interval?: BillingInterval) {
		setCheckoutLoading(planId);
		setError(null);
		try {
			const result = await orpc.payments.checkout.create.call({
				planId,
				interval,
				successUrl: "/settings?tab=billing",
				cancelUrl: "/settings?tab=billing",
			});
			if (result?.url) {
				window.location.href = result.url;
			}
		} catch (e) {
			log.error("checkout failed", { err: e });
			setError(tp(paymentsErrorKey(e) ?? "choosePlan.error"));
		} finally {
			setCheckoutLoading(null);
		}
	}

	async function openPortal() {
		setError(null);
		try {
			const result = await orpc.payments.portal.open.call({
				returnUrl: "/settings?tab=billing",
			});
			if (result?.url) {
				window.location.href = result.url;
			}
		} catch (err) {
			log.warn("portal failed", { err });
			setError(tp(paymentsErrorKey(err) ?? "errors.portal"));
		}
	}

	if (loading) {
		return (
			<div className="space-y-6" aria-busy="true">
				<BillingSkeleton />
			</div>
		);
	}

	const resolve = (id: PlanId): PlanTranslations => ({
		name: tp(`plans.${id}.name`),
		description: tp(`plans.${id}.description`),
		priceSuffix: tp(`plans.${id}.priceSuffix`),
		yearlyPriceSuffix: tp(`plans.${id}.yearlyPriceSuffix`),
		featureLabels: tp.raw(`plans.${id}.featureLabels`) as Record<
			string,
			string
		>,
		ctaLabel:
			activePlanId === id
				? t("organizations.settings.billingCurrent")
				: tp(`plans.${id}.ctaLabel`),
	});

	const tiers = buildPricingTiers({
		audience: "saas",
		t: resolve,
		onCtaClick: checkout,
		loadingId: checkoutLoading,
		pendingLabel: tp("choosePlan.redirecting"),
		allDisabled: checkoutLoading !== null || impersonating,
	});

	const tiersWithCurrent = tiers.map((tier) => ({
		...tier,
		disabled:
			tier.disabled ||
			(activePlanId === tier.id && tier.id !== "free") ||
			(tier.id === "free" && (!activeSub || activePlanId === "free")),
		onCtaClick: activePlanId === tier.id ? undefined : tier.onCtaClick,
	}));

	return (
		<div className="motion-reveal space-y-6">
			<ManualPlanNotice />
			<Card className="py-0">
				<CardContent className="space-y-4 p-6 md:p-8">
					<div className="flex flex-wrap items-center justify-between gap-4">
						<div className="flex min-w-0 items-center gap-3">
							<AreaIcon area="billing">
								<CreditCard />
							</AreaIcon>
							<div className="min-w-0">
								<p className="font-medium text-sm">
									{activeSub
										? tp("planInterval", {
												plan: tp(`plans.${activePlanId}.name`),
												interval: tp(
													activeInterval === "year"
														? "choosePlan.yearly"
														: "choosePlan.monthly",
												),
											})
										: onHeldPlan
											? tp(`plans.${activePlanId}.name`)
											: t("organizations.settings.billingNoPlan")}
								</p>
							</div>
						</div>
						{activeSub || onHeldPlan ? (
							<Badge variant="secondary" className="gap-1.5">
								{t("organizations.settings.billingCurrentPlan")}
							</Badge>
						) : (
							<Badge variant="outline">{tp("plans.free.name")}</Badge>
						)}
					</div>

					{activeSub && (
						<div className="flex flex-col gap-3 rounded-xl bg-muted/60 p-4 sm:flex-row sm:items-center sm:justify-between">
							<div>
								<p className="font-medium text-sm">
									{t("organizations.settings.billingManagePortal")}
								</p>
								<p className="text-muted-foreground text-xs">
									{t("organizations.settings.billingPortalHint")}
								</p>
							</div>
							<Button
								variant="outline"
								size="sm"
								onClick={openPortal}
								disabled={impersonating}
							>
								<ExternalLink className="size-4" />
								{t("organizations.settings.billingManagePortal")}
							</Button>
						</div>
					)}
				</CardContent>
			</Card>

			{impersonating && <ImpersonationNotice />}

			{error && (
				<div className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">
					{error}
				</div>
			)}

			<PricingCompact
				tiers={tiersWithCurrent}
				popularLabel={tp("choosePlan.popular")}
				monthlyLabel={tp("choosePlan.monthly")}
				yearlyLabel={tp("choosePlan.yearly")}
				yearlyBadge={tp("choosePlan.yearlyBadge")}
			/>
		</div>
	);
}
