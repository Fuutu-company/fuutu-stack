import { paymentsConfig } from "@fuutu/payments/config";
import { PageHeader } from "@fuutu/ui";
import { getTranslations } from "next-intl/server";
import { redirectToOrgRoute } from "@/lib/org-route";
import { ChoosePlan } from "@/modules/app/payments/choose-plan";

export default async function ChoosePlanPage() {
	// Org billing is org-only: plans are bought on the billing page of the
	// org in the URL — never for the session's active org from here.
	if (paymentsConfig.billingAttachedTo === "organization") {
		return redirectToOrgRoute("settings/billing");
	}
	const t = await getTranslations("payments.choosePlan");
	return (
		<div className="mx-auto max-w-6xl space-y-8">
			<PageHeader variant="compact" title={t("title")} />
			<ChoosePlan />
		</div>
	);
}
