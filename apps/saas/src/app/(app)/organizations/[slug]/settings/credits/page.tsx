import { paymentsConfig } from "@fuutu/payments/config";
import { notFound } from "next/navigation";
import {
	requireOrgMembership,
	requireOrgSettingsSection,
} from "@/lib/auth-server";
import { OrgCreditBalanceView } from "@/modules/app/credits/org-credit-balance-view";

export default async function OrgCreditsPage({
	params,
}: {
	params: Promise<{ slug: string }>;
}) {
	if (!paymentsConfig.creditsEnabled) notFound();
	const { slug } = await params;
	// The [slug] layout doesn't re-run on soft navigation.
	await requireOrgMembership(slug);
	await requireOrgSettingsSection(slug, "credits");
	return (
		<div className="mx-auto max-w-4xl space-y-6">
			<OrgCreditBalanceView slug={slug} />
		</div>
	);
}
