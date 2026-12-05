import { paymentsConfig } from "@fuutu/payments/config";
import { PageHeader } from "@fuutu/ui";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { redirectToOrgRoute } from "@/lib/org-route";
import { ChoosePlanSkeleton } from "@/modules/app/components/route-skeletons";
import { RouteSkeleton } from "@/modules/app/components/skeletons";
import { ChoosePlan } from "@/modules/app/payments/choose-plan";

export default async function ChoosePlanPage() {
	// Org billing is org-only: plans are bought on the billing page of the
	// org in the URL — never for the session's active org from here. No
	// loading.tsx above: the redirect must be a 307, not a meta refresh
	// after a streamed fallback — the plans suspend below instead.
	if (paymentsConfig.billingAttachedTo === "organization") {
		return redirectToOrgRoute("settings/billing");
	}
	return (
		<Suspense
			fallback={
				<RouteSkeleton width="6xl" className="space-y-8">
					<ChoosePlanSkeleton />
				</RouteSkeleton>
			}
		>
			<PersonalChoosePlan />
		</Suspense>
	);
}

async function PersonalChoosePlan() {
	const t = await getTranslations("payments.choosePlan");
	return (
		<div className="mx-auto max-w-6xl space-y-8">
			<PageHeader variant="compact" title={t("title")} />
			<ChoosePlan />
		</div>
	);
}
