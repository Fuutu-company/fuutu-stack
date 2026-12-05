"use client";

import { config } from "@fuutu/config";
import { paymentsConfig } from "@fuutu/payments/config";
import { AreaIcon, Card, CardContent } from "@fuutu/ui";
import { useQuery } from "@tanstack/react-query";
import { Gift } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { orpc } from "@/utils/orpc";

/**
 * The plan support assigned by hand (`paymentsConfig.manualBilling`), on
 * the customer's billing page: which plan, until when, and support's note.
 * Renders nothing when there is none or the module is off.
 */
export function ManualPlanNotice({
	organizationId,
}: {
	organizationId?: string;
}) {
	const t = useTranslations("payments.manualBilling.banner");
	const tPlans = useTranslations("payments.plans");
	const format = useFormatter();
	const query = useQuery(
		orpc.payments.subscription.manual.queryOptions({
			input: organizationId ? { organizationId } : {},
			enabled: paymentsConfig.manualBilling.enabled,
		}),
	);
	const plan = query.data;
	if (!plan) return null;
	const name = tPlans.has(`${plan.planId}.name`)
		? tPlans(`${plan.planId}.name`)
		: plan.planId;

	return (
		<Card className="py-0" data-testid="manual-plan-notice">
			<CardContent className="flex items-start gap-3 p-6 md:p-8">
				<AreaIcon area="billing">
					<Gift />
				</AreaIcon>
				<div className="min-w-0 space-y-1">
					<p className="font-medium text-sm">
						{t("title", { plan: name, appName: config.app.name })}
					</p>
					<p className="text-muted-foreground text-sm" data-volatile>
						{plan.endsAt
							? t("until", {
									date: format.dateTime(new Date(plan.endsAt), {
										dateStyle: "long",
									}),
								})
							: t("unlimited")}
					</p>
					{plan.customerNote ? (
						<p className="break-words text-sm">{plan.customerNote}</p>
					) : null}
				</div>
			</CardContent>
		</Card>
	);
}
