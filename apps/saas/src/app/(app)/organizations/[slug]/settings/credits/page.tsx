import { paymentsConfig } from "@fuutu/payments/config";
import { notFound } from "next/navigation";
import { requireOrgSettingsSection } from "@/lib/auth-server";
import { OrgCreditBalanceView } from "@/modules/app/credits/org-credit-balance-view";

export default async function OrgCreditsPage({
	params,
}: {
	params: Promise<{ slug: string }>;
}) {
	if (!paymentsConfig.creditsEnabled) notFound();
	const { slug } = await params;
	// Members go to My membership.
	await requireOrgSettingsSection(slug, "credits");
	return (
		<div className="mx-auto max-w-4xl space-y-6">
			<OrgCreditBalanceView slug={slug} />
		</div>
	);
}
