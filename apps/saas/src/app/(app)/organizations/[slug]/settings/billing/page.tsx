import { renderSlot } from "@app/slots";
import { env } from "@fuutu/env/saas";
import {
	isPaymentsEnabled,
	type PaymentProviderId,
	paymentsConfig,
} from "@fuutu/payments/config";
import { getPlanPriceIds } from "@fuutu/payments/config.server";
import { redirect } from "next/navigation";
import { appSlots } from "@/app-slots";
import {
	requireOrgMembership,
	requireOrgSettingsSection,
} from "@/lib/auth-server";
import { OrgSettingsBilling } from "@/modules/app/organizations/org-settings-billing";

interface Props {
	params: Promise<{ slug: string }>;
}

/**
 * Per-provider credential check. `custom` can't be verified statically
 * (kit users wire their own provider), `noop` is never a real provider.
 */
const PROVIDER_CREDENTIALS_CONFIGURED: Record<PaymentProviderId, boolean> = {
	polar: Boolean(env.POLAR_ACCESS_TOKEN),
	stripe: Boolean(env.STRIPE_SECRET_KEY),
	creem: Boolean(env.CREEM_API_KEY),
	custom: true,
	noop: false,
};

export default async function BillingPage({ params }: Props) {
	if (paymentsConfig.billingAttachedTo !== "organization") {
		redirect("/dashboard");
	}
	const { slug } = await params;
	// The [slug] layout stays cached on a soft navigation (QA N10).
	await requireOrgMembership(slug);
	await requireOrgSettingsSection(slug, "billing");
	const paymentsEnabled =
		isPaymentsEnabled() &&
		PROVIDER_CREDENTIALS_CONFIGURED[paymentsConfig.provider];
	return (
		<div className="mx-auto max-w-4xl space-y-6">
			{renderSlot(appSlots.orgBillingTop, { slug })}
			<OrgSettingsBilling
				slug={slug}
				paymentsEnabled={paymentsEnabled}
				productIds={getPlanPriceIds()}
			/>
			{renderSlot(appSlots.orgBillingBottom, { slug })}
		</div>
	);
}
